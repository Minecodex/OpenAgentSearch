use super::{Reader, omitted};
use crate::Result;
use scraper::ElementRef;

struct Cell {
    html: String,
    across: usize,
    down: usize,
}
struct Row {
    cells: Vec<usize>,
    head: bool,
    all_headers: bool,
}

impl Reader {
    pub(super) fn table(
        &self,
        table: ElementRef<'_>,
        out: &mut String,
        depth: usize,
    ) -> Result<()> {
        let mut rows = Vec::new();
        let mut cells = Vec::new();
        let mut caption = String::new();
        for group in table.child_elements().filter(|e| !omitted(*e)) {
            match group.value().name() {
                "caption" => self.children(group, &mut caption, depth + 1)?,
                "tr" => self.table_row(group, false, 1, &mut rows, &mut cells, depth)?,
                "thead" | "tbody" | "tfoot" => {
                    let section: Vec<_> = group
                        .child_elements()
                        .filter(|e| e.value().name() == "tr" && !omitted(*e))
                        .collect();
                    for (index, tr) in section.iter().enumerate() {
                        self.table_row(
                            *tr,
                            group.value().name() == "thead",
                            section.len() - index,
                            &mut rows,
                            &mut cells,
                            depth,
                        )?;
                    }
                }
                _ => {}
            }
        }
        if !caption.is_empty() {
            out.push_str("<p>");
            out.push_str(&caption);
            out.push_str("</p>");
        }
        if rows.is_empty() {
            return Ok(());
        }
        let head_count = rows
            .iter()
            .take_while(|row| row.head)
            .count()
            .max(usize::from(rows[0].all_headers));
        // A nested or exceptionally wide table has no faithful pipe-table form.
        // Keep every original row/cell in order without multiplying its contents.
        let nested = cells.iter().any(|c| c.html.contains("<table>"));
        if !nested
            && let Some(grid) = grid(&rows, &cells)
            && write_grid(out, &grid, &cells, head_count)
        {
            return Ok(());
        }
        for row in rows {
            out.push_str("<div>");
            for (i, cell) in row.cells.iter().enumerate() {
                if i > 0 {
                    out.push_str(" | ");
                }
                out.push_str(&cells[*cell].html);
            }
            out.push_str("</div>");
        }
        Ok(())
    }

    fn table_row(
        &self,
        tr: ElementRef<'_>,
        head: bool,
        remaining: usize,
        rows: &mut Vec<Row>,
        cells: &mut Vec<Cell>,
        depth: usize,
    ) -> Result<()> {
        let mut row = Row {
            cells: Vec::new(),
            head,
            all_headers: true,
        };
        for cell in tr
            .child_elements()
            .filter(|e| matches!(e.value().name(), "th" | "td") && !omitted(*e))
        {
            let value = cell.value();
            let mut html = String::new();
            self.children(cell, &mut html, depth + 3)?;
            let span = |key| {
                value
                    .attr(key)
                    .and_then(|n| n.parse::<usize>().ok())
                    .unwrap_or(1)
            };
            row.all_headers &= value.name() == "th";
            row.cells.push(cells.len());
            let height = span("rowspan");
            cells.push(Cell {
                html,
                across: span("colspan").max(1),
                down: if height == 0 {
                    remaining
                } else {
                    height.min(remaining)
                },
            });
        }
        rows.push(row);
        Ok(())
    }
}

fn grid(rows: &[Row], cells: &[Cell]) -> Option<Vec<Vec<Option<usize>>>> {
    const MAX_COLUMNS: usize = 128;
    const MAX_SLOTS: usize = 100_000;
    if rows.len() > MAX_SLOTS {
        return None;
    }
    let mut grid: Vec<Vec<Option<usize>>> = vec![vec![]; rows.len()];
    for (r, row) in rows.iter().enumerate() {
        let mut col = 0;
        for &id in &row.cells {
            while grid[r].get(col).copied().flatten().is_some() {
                col += 1;
            }
            let cell = &cells[id];
            let end = col.checked_add(cell.across)?;
            if end > MAX_COLUMNS || end * rows.len() > MAX_SLOTS {
                return None;
            }
            for line in grid.iter_mut().skip(r).take(cell.down) {
                line.resize(line.len().max(end), None);
                for slot in &mut line[col..end] {
                    if slot.replace(id).is_some() {
                        return None;
                    }
                }
            }
            col = end;
        }
    }
    Some(grid)
}

fn write_grid(
    out: &mut String,
    grid: &[Vec<Option<usize>>],
    cells: &[Cell],
    head_count: usize,
) -> bool {
    let width = grid.iter().map(Vec::len).max().unwrap_or(0);
    if width == 0 {
        return true;
    }
    let start = out.len();
    let max_size = cells
        .iter()
        .map(|c| c.html.len())
        .sum::<usize>()
        .saturating_mul(6)
        .saturating_add(65536)
        .min(8 * 1024 * 1024);
    out.push_str("<table><thead><tr>");
    for col in 0..width {
        out.push_str("<th>");
        let mut previous = None;
        for row in grid.iter().take(head_count) {
            if let Some(id) = row.get(col).copied().flatten()
                && Some(id) != previous
                && !cells[id].html.trim().is_empty()
            {
                if previous.is_some() {
                    out.push_str(" / ");
                }
                out.push_str(&cells[id].html);
                previous = Some(id);
            }
        }
        out.push_str("</th>");
        if out.len() - start > max_size {
            out.truncate(start);
            return false;
        }
    }
    out.push_str("</tr></thead><tbody>");
    for row in grid.iter().skip(head_count) {
        out.push_str("<tr>");
        for col in 0..width {
            out.push_str("<td>");
            if let Some(id) = row.get(col).copied().flatten() {
                out.push_str(&cells[id].html);
            }
            out.push_str("</td>");
            if out.len() - start > max_size {
                out.truncate(start);
                return false;
            }
        }
        out.push_str("</tr>");
    }
    out.push_str("</tbody></table>");
    true
}
