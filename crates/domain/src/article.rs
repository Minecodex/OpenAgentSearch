use crate::{Error, Result};
use pulldown_cmark::{Event, Options, Parser, TagEnd};
use serde_json::{Value, json};

mod html;

#[derive(Debug, Clone)]
pub struct Block {
    pub markdown: String,
    pub text: String,
}
#[derive(Debug, Clone)]
pub struct Article {
    pub title: String,
    pub blocks: Vec<Block>,
}
impl Article {
    pub fn html(body: &str) -> Result<Self> {
        Self::html_at(body, None)
    }

    pub fn html_at(body: &str, url: Option<&str>) -> Result<Self> {
        html::convert(body, url)
    }
    pub fn markdown(title: &str, body: &str) -> Result<Self> {
        let mut blocks = Vec::new();
        let mut depth = 0;
        let mut start = 0;
        for (event, range) in Parser::new_ext(body, markdown_options()).into_offset_iter() {
            match event {
                Event::Start(_) => {
                    if depth == 0 {
                        start = range.start
                    }
                    depth += 1;
                }
                Event::End(_) => {
                    depth -= 1;
                    if depth == 0 {
                        let md = body[start..range.end].trim().to_owned();
                        let text = plain(&md);
                        if !text.trim().is_empty() {
                            blocks.push(Block { markdown: md, text });
                        }
                    }
                }
                Event::Text(t) if depth == 0 => blocks.push(Block {
                    markdown: t.to_string(),
                    text: t.to_string(),
                }),
                _ => {}
            }
        }
        if blocks.is_empty() && !body.trim().is_empty() {
            blocks.push(Block {
                markdown: body.to_owned(),
                text: plain(body),
            });
        }
        if blocks.is_empty() || blocks.iter().all(|b| b.text.trim().is_empty()) {
            return Err(Error::new(
                "CONTENT_UNAVAILABLE",
                502,
                "未取得有效正文。",
                "No article content was obtained.",
            ));
        }
        Ok(Self {
            title: title.into(),
            blocks,
        })
    }
    pub fn plain_text(title: &str, body: &str) -> Result<Self> {
        if body.trim().is_empty() {
            return Err(Error::new(
                "CONTENT_UNAVAILABLE",
                502,
                "没有可用于总结的文本。",
                "No readable text is available for synthesis.",
            ));
        }
        Ok(Self {
            title: title.to_owned(),
            blocks: vec![Block {
                markdown: escaped(body),
                text: body.to_owned(),
            }],
        })
    }
    pub fn text(&self) -> String {
        self.blocks
            .iter()
            .map(|b| b.text.as_str())
            .collect::<Vec<_>>()
            .join("\n\n")
    }
    pub fn markdown_text(&self) -> String {
        self.blocks
            .iter()
            .map(|b| b.markdown.as_str())
            .collect::<Vec<_>>()
            .join("\n\n")
    }
    pub fn data(&self, url: &str, final_url: Option<&str>, limit: usize) -> Value {
        let full_md = self.markdown_text();
        let full_text = self.text();
        let mut md = String::new();
        let mut text = String::new();
        let (mut md_chars, mut text_chars) = (0, 0);
        for b in &self.blocks {
            let separator = if md.is_empty() { "" } else { "\n\n" };
            let next_md = md_chars + separator.len() + b.markdown.chars().count();
            let next_text = text_chars + separator.len() + b.text.chars().count();
            if next_md <= limit && next_text <= limit {
                md.push_str(separator);
                md.push_str(&b.markdown);
                text.push_str(separator);
                text.push_str(&b.text);
                md_chars = next_md;
                text_chars = next_text;
            } else {
                let mut remaining =
                    limit.saturating_sub(md_chars.max(text_chars) + separator.len());
                if remaining > 0 {
                    md.push_str(separator);
                    text.push_str(separator);
                    for c in b.text.chars() {
                        let escape = markdown_escape(c);
                        let cost = 1 + usize::from(escape);
                        if cost > remaining {
                            break;
                        }
                        if escape {
                            md.push('\\');
                        }
                        md.push(c);
                        text.push(c);
                        remaining -= cost;
                    }
                }
                break;
            }
        }
        let mut data = json!({"url":url,"title":self.title,"markdown":md,"text":text,
            "truncated":md!=full_md||text!=full_text,
            "lengths":{"markdown":{"original":full_md.chars().count(),"retained":md.chars().count()},
                "text":{"original":full_text.chars().count(),"retained":text.chars().count()}}});
        if let Some(u) = final_url {
            data["final_url"] = json!(u);
        }
        data
    }
}
fn markdown_options() -> Options {
    // Match the console's GFM renderer. Smart punctuation and math extensions
    // would rewrite quoted strings and consume literal financial notation.
    Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_GFM
}

fn plain(md: &str) -> String {
    let mut out = String::new();
    for event in Parser::new_ext(md, markdown_options()) {
        match event {
            Event::Text(t) | Event::Code(t) => out.push_str(&t),
            Event::SoftBreak | Event::HardBreak => out.push('\n'),
            Event::End(TagEnd::TableCell) => out.push('\t'),
            Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::CodeBlock
                | TagEnd::Item
                | TagEnd::TableHead
                | TagEnd::TableRow
                | TagEnd::BlockQuote(_),
            ) if !out.ends_with('\n') => out.push('\n'),
            _ => {}
        }
    }
    out.trim().to_owned()
}
fn markdown_escape(c: char) -> bool {
    "\\`*_[]<>#".contains(c)
}
fn escaped(t: &str) -> String {
    let mut out = String::new();
    for c in t.chars() {
        if markdown_escape(c) {
            out.push('\\')
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dual_render_and_unicode_limits() {
        let a=Article::html("<html><title>观测</title><body><nav>忽略</nav><main><h1>雨量</h1><p>读<strong>毫米</strong>与<a href='https://example.org'>资料</a>。</p><pre>code</pre></main></body></html>").unwrap();
        assert!(!a.text().contains("忽略"));
        assert!(a.markdown_text().contains("**毫米**"));
        for n in 1..80 {
            let d = a.data("https://example.org", None, n);
            assert!(d["markdown"].as_str().unwrap().chars().count() <= n);
            assert!(d["text"].as_str().unwrap().chars().count() <= n);
        }
    }
    #[test]
    fn native_markdown_preserves_tables_and_code() {
        let a = Article::markdown(
            "Title",
            "# Title\n\n| A | B |\n|---|---|\n|1|2|\n\n```rs\nlet a=1;\n```",
        )
        .unwrap();
        assert!(a.text().contains("let a=1;"));
        assert!(a.markdown_text().contains("|1|2|"));
    }
    #[test]
    fn page_text_keeps_literal_quotes_ranges_and_prices() {
        let literal = r#"Owners' "Core CPI" -- $12 to $19..."#;
        let article = Article::html(&format!("<p>{literal}</p>")).unwrap();
        assert_eq!(article.text(), literal);
    }
    #[test]
    fn large_punctuation_block_keeps_exact_unicode_and_escaped_prefix_after_code() {
        let raw = "字*".repeat(50000);
        let article = Article {
            title: String::new(),
            blocks: vec![
                Block {
                    markdown: "`hi`".into(),
                    text: "hi".into(),
                },
                Block {
                    markdown: escaped(&raw),
                    text: raw,
                },
            ],
        };
        // Six characters of Markdown before the tail, then 10000 complete
        // groups and one scalar. The next '*' needs two Markdown characters.
        let data = article.data("https://example.org", None, 30008);
        assert_eq!(
            data["markdown"],
            format!("`hi`\n\n{}字", "字\\*".repeat(10000))
        );
        assert_eq!(data["text"], format!("hi\n\n{}字", "字*".repeat(10000)));
        assert_eq!(data["lengths"]["markdown"]["retained"], 30007);
        assert_eq!(data["lengths"]["text"]["retained"], 20005);
        assert_eq!(data["truncated"], true);
    }
}
