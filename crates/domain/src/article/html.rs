use super::Article;
use crate::{Error, Result};
use htmd::{HtmlToMarkdown, options::Options};
use scraper::{ElementRef, Html, Selector};
use std::sync::LazyLock;
use url::Url;

mod table;

static BODY: LazyLock<Selector> = LazyLock::new(|| Selector::parse("body").unwrap());
static TITLE: LazyLock<Selector> = LazyLock::new(|| Selector::parse("title").unwrap());
const MAX_DEPTH: usize = 128;

pub(super) fn convert(html: &str, base: Option<&str>) -> Result<Article> {
    let parsed = Html::parse_document(html);
    let title = parsed
        .select(&TITLE)
        .next()
        .map(|e| e.text().collect::<String>())
        .unwrap_or_default();
    let root = parsed
        .select(&BODY)
        .next()
        .unwrap_or_else(|| parsed.root_element());
    let reader = Reader {
        base: base.and_then(|s| Url::parse(s).ok()),
    };
    let mut clean = String::new();
    reader.element(root, &mut clean, 0)?;
    let converter = HtmlToMarkdown::builder()
        .options(Options {
            bare_pre_as_code_block: true,
            pad_table_cells: false,
            ..Default::default()
        })
        .build();
    let md = converter
        .convert(clean.as_str())
        .map_err(|_| Error::internal())?;
    Article::markdown(&title, &md)
}

struct Reader {
    base: Option<Url>,
}

fn omitted(el: ElementRef<'_>) -> bool {
    let e = el.value();
    matches!(
        e.name(),
        "head"
            | "nav"
            | "script"
            | "style"
            | "template"
            | "noscript"
            | "form"
            | "input"
            | "textarea"
            | "select"
            | "button"
            | "dialog"
            | "iframe"
            | "object"
            | "embed"
            | "base"
            | "link"
            | "meta"
    ) || matches!(
        e.attr("role"),
        Some("navigation" | "dialog" | "textbox" | "listbox")
    ) || ["hidden", "inert"].iter().any(|key| e.attr(key).is_some())
        || e.attr("aria-hidden")
            .is_some_and(|v| v.eq_ignore_ascii_case("true"))
        || e.attr("contenteditable")
            .is_some_and(|v| !v.eq_ignore_ascii_case("false"))
        || e.attr("style").is_some_and(|style| {
            style.split(';').any(|rule| {
                let Some((key, value)) = rule.split_once(':') else {
                    return false;
                };
                let value = value.split('!').next().unwrap_or("").trim();
                match key.trim().to_ascii_lowercase().as_str() {
                    "display" => value.eq_ignore_ascii_case("none"),
                    "opacity" => value.parse::<f32>().is_ok_and(|n| n == 0.0),
                    "visibility" => {
                        value.eq_ignore_ascii_case("hidden")
                            || value.eq_ignore_ascii_case("collapse")
                    }
                    "content-visibility" => value.eq_ignore_ascii_case("hidden"),
                    _ => false,
                }
            })
        })
}

// Rebuild a passive subset so formatting never serializes form values, scripts,
// tracking URLs or arbitrary HTML attributes into Markdown.
impl Reader {
    fn children(&self, el: ElementRef<'_>, out: &mut String, depth: usize) -> Result<()> {
        for node in el.children() {
            if let Some(text) = node.value().as_text() {
                escape(out, text);
            } else if let Some(child) = ElementRef::wrap(node) {
                self.element(child, out, depth + 1)?;
            }
        }
        Ok(())
    }

    fn element(&self, el: ElementRef<'_>, out: &mut String, depth: usize) -> Result<()> {
        if omitted(el) {
            return Ok(());
        }
        if depth > MAX_DEPTH {
            return Err(Error::new(
                "CONTENT_UNAVAILABLE",
                502,
                "网页正文嵌套过深。",
                "The page content is nested too deeply.",
            ));
        }
        let e = el.value();
        let tag = e.name();
        match tag {
            "table" => return self.table(el, out, depth),
            "br" | "hr" => {
                out.push_str(if tag == "br" { "<br>" } else { "<hr>" });
                return Ok(());
            }
            "img" | "svg" | "canvas" | "video" | "audio" | "math" => {
                if let Some(label) = e.attr("alt").or(e.attr("aria-label")).or(e.attr("title")) {
                    escape(out, label);
                }
                return Ok(());
            }
            "details" if e.attr("open").is_none() => {
                if let Some(summary) = el.child_elements().find(|n| n.value().name() == "summary") {
                    self.element(summary, out, depth + 1)?;
                }
                return Ok(());
            }
            _ => {}
        }
        let url = (tag == "a")
            .then(|| e.attr("href").and_then(|v| self.link(v)))
            .flatten();
        let tag = match tag {
            "a" if url.is_some() => "a",
            // When an emphasis boundary is punctuation, adjacent text can make
            // its Markdown delimiters literal (29<em>°C</em>, <em>$</em>12).
            "em" | "i" | "strong" | "b" | "del" | "s" if !emphasis_has_word_edges(el) => "span",
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "ol" | "ul" | "li" | "pre" | "code"
            | "blockquote" | "strong" | "b" | "em" | "i" | "del" | "s" => tag,
            "body" | "main" | "article" | "section" | "header" | "footer" | "aside" | "div"
            | "figure" | "figcaption" | "address" | "dt" | "dd" | "dl" | "summary" => "div",
            _ => "span",
        };
        out.push('<');
        out.push_str(tag);
        if let Some(url) = url {
            out.push_str(" href=\"");
            escape(out, url.as_str());
            out.push('"');
        }
        if tag == "ol"
            && let Some(start) = e.attr("start").and_then(|s| s.parse::<u32>().ok())
        {
            out.push_str(&format!(" start=\"{start}\""));
        }
        out.push('>');
        let content_start = out.len();
        self.children(el, out, depth)?;
        if content_start == out.len()
            && let Some(label) = e.attr("aria-label").or(e.attr("title"))
        {
            escape(out, label);
        }
        out.push_str("</");
        out.push_str(tag);
        out.push('>');
        Ok(())
    }

    fn link(&self, href: &str) -> Option<Url> {
        let href = href.trim();
        if href.is_empty() || href.starts_with('#') {
            return None;
        }
        let mut url = Url::options()
            .base_url(self.base.as_ref())
            .parse(href)
            .ok()?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return None;
        }
        if url.query_pairs().any(|(k, _)| {
            let key = k.to_ascii_lowercase();
            matches!(key.as_str(), "code" | "key" | "sid" | "state")
                || [
                    "token",
                    "password",
                    "secret",
                    "signature",
                    "credential",
                    "session",
                    "auth",
                    "api_key",
                    "apikey",
                    "jwt",
                    "saml",
                ]
                .iter()
                .any(|s| key.contains(s))
        }) {
            return None;
        }
        if url.fragment().is_some_and(|s| s.contains(['=', '?'])) {
            url.set_fragment(None);
        }
        Some(url)
    }
}

fn emphasis_has_word_edges(el: ElementRef<'_>) -> bool {
    let mut chars = el
        .text()
        .flat_map(str::chars)
        .filter(|c| !c.is_whitespace());
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_alphanumeric() && chars.last().unwrap_or(first).is_alphanumeric()
}

fn escape(out: &mut String, value: &str) {
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dashboard_siblings_inline_values_and_illustration_labels_survive() {
        let html = r#"<title>Station</title><article><header><h1>Forecast</h1></header><p>Day <span>29</span><em>°C</em></p></article>
            <section><time>14:00</time><div><span>29.7</span><em>℃</em></div>
            <div><span>Humidity </span><b>52%</b></div><div>东风<span>1级</span></div>
            <img alt="Rain radar" src="https://example.invalid/secret-image"></section>
            <article><h2>Tomorrow</h2>Night 19°C</article>
            <nav>Navigation canary</nav><p hidden>Hidden canary</p><p style="display: none !important">Hidden canary</p>
            <form>Private canary<input value="private"></form><script>Script canary</script>"#;
        let article = Article::html(html).unwrap();
        for expected in [
            "Forecast",
            "Day 29°C",
            "14:00",
            "29.7℃",
            "Humidity 52%",
            "东风1级",
            "Rain radar",
            "Tomorrow",
            "Night 19°C",
        ] {
            assert!(
                article.text().contains(expected),
                "{expected} in {}",
                article.text()
            );
        }
        assert!(!article.markdown_text().contains("canary"));
        assert!(!article.markdown_text().contains("secret-image"));
    }
    #[test]
    fn links_lists_and_code_preserve_meaning_without_signed_destinations() {
        let doc=Article::html_at(r#"<ol start="3"><li><a href="../series/CPI">CPI</a></li><li>
            <a href="/login?access_token=private">Member</a> <a href="javascript:alert(1)">External</a></li></ol>
            <pre>fn main() {}</pre>"#, Some("https://data.example/search/terms")).unwrap();
        let md = doc.markdown_text();
        assert!(
            md.contains("https://data.example/series/CPI")
                && md.contains("3.")
                && md.contains("fn main()")
        );
        assert!(doc.text().contains("Member") && doc.text().contains("External"));
        assert!(!md.contains("private") && !md.contains("javascript:"));
    }
    #[test]
    fn merged_financial_and_rail_tables_keep_every_heading_cell_and_caption() {
        let doc=Article::html(r#"<table><caption>Service availability</caption><thead>
            <tr><th rowspan="2">Train</th><th colspan="2">Seats</th></tr><tr><th>First</th><th>Second</th></tr>
            </thead><tbody><tr><th>G101</th><td>12</td><td>0</td></tr></tbody></table>
            <table><tr><td>Indicator</td><td>CPI</td></tr><tr><td>Period</td><td>October</td></tr></table>"#).unwrap();
        let md = doc.markdown_text();
        for cell in [
            "Service availability",
            "Train",
            "Seats / First",
            "Seats / Second",
            "G101",
            "12",
            "0",
            "CPI",
            "October",
        ] {
            assert!(md.contains(cell), "{cell} in {md}");
        }
        let row = md
            .lines()
            .find(|s| s.contains("G101"))
            .unwrap()
            .split('|')
            .map(str::trim)
            .collect::<Vec<_>>();
        assert_eq!(row, ["", "G101", "12", "0", ""]);
    }
}
