//! An entry as a ticket: the JSON the ticket printer's service takes (its `blocks.ts`).
//! Paper has no links or colors, so markdown is reduced to the blocks it can draw.

use chrono_tz::Tz;
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde_json::{Value, json};

use crate::entries::{Author, Entry};

/// The service takes up to 100 blocks; the rest of the ticket needs a few.
const MAX_BODY_BLOCKS: usize = 90;
const MAX_ITEMS: usize = 100;

/// The ticket for an entry: its title, its summary if it has one, who it's from and, when
/// Sidenote is reachable by a public address, a QR code to the whole thing. `expires_at` is
/// when the service should give up on printing it.
pub fn for_entry(entry: &Entry, link_base: Option<&str>, tz: Tz, expires_at: &str) -> Value {
    let mut blocks = vec![json!({ "type": "heading", "text": plain(&entry.title) })];
    let body = markdown_blocks(&entry.summary);
    if !body.is_empty() {
        blocks.push(json!({ "type": "divider" }));
        blocks.extend(body);
    }
    blocks.push(json!({ "type": "divider" }));
    let from = match &entry.author {
        Author::Agent { name, .. } => name.as_str(),
        Author::Owner => "You",
        Author::System => "Sidenote",
    };
    let when = chrono::DateTime::parse_from_rfc3339(&entry.surfaced_at)
        .map(|at| at.with_timezone(&tz).format(" · %a %-d %b, %H:%M").to_string())
        .unwrap_or_default();
    blocks.push(json!({ "type": "text", "text": format!("{from}{when}"), "size": "small", "align": "center" }));
    if let Some(base) = link_base {
        blocks.push(json!({ "type": "qr", "data": format!("{base}/entries/{}", entry.id) }));
    }
    json!({ "title": clip(&entry.title, 200), "expiresAt": expires_at, "blocks": blocks })
}

/// What the "print a test" button prints.
pub fn test(name: &str, expires_at: &str) -> Value {
    json!({
        "title": "Sidenote test",
        "expiresAt": expires_at,
        "blocks": [
            { "type": "heading", "text": "Sidenote can print here", "align": "center" },
            { "type": "text", "text": format!("This is a test of {name}."), "align": "center" },
        ],
    })
}

fn clip(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// `[[#95]]` reads as `#95` on paper.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("[[#") {
        let after = &rest[start + 3..];
        let digits = after.chars().take_while(char::is_ascii_digit).count();
        if digits > 0 && after[digits..].starts_with("]]") {
            out.push_str(&rest[..start]);
            out.push('#');
            out.push_str(&after[..digits]);
            rest = &after[digits + 2..];
        } else {
            out.push_str(&rest[..start + 3]);
            rest = after;
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

struct Item {
    text: String,
    /// `Some` for `- [ ]` and `- [x]`.
    done: Option<bool>,
    /// Carries its own number. The service's lists always draw a bullet, so it's sent as text.
    numbered: bool,
}

#[derive(Default)]
struct Builder {
    blocks: Vec<Value>,
    text: String,
    /// Open lists, innermost last: the next number, for numbered ones.
    lists: Vec<Option<u64>>,
    items: Vec<Item>,
    done: Option<bool>,
    row: Vec<String>,
}

impl Builder {
    fn take(&mut self) -> Option<String> {
        let text = plain(&std::mem::take(&mut self.text));
        (!text.is_empty()).then_some(text)
    }

    fn end_paragraph(&mut self) {
        if self.lists.is_empty() {
            if let Some(text) = self.take() {
                self.blocks.push(json!({ "type": "text", "text": text }));
            }
        } else if !self.text.is_empty() {
            self.text.push('\n');
        }
    }

    fn end_item(&mut self) {
        let Some(mut text) = self.take() else { return };
        let numbered = matches!(self.lists.as_slice(), [Some(_)]) && self.done.is_none();
        if let Some(Some(number)) = self.lists.last_mut() {
            text = format!("{number}. {text}");
            *number += 1;
        }
        if self.lists.len() > 1 {
            text = format!("– {text}");
        }
        self.items.push(Item { text, done: self.done.take(), numbered });
    }

    fn end_list(&mut self) {
        for chunk in std::mem::take(&mut self.items).chunk_by(|a, b| (a.done.is_some(), a.numbered) == (b.done.is_some(), b.numbered)) {
            for chunk in chunk.chunks(MAX_ITEMS) {
                self.blocks.push(if chunk[0].done.is_some() {
                    let items: Vec<Value> =
                        chunk.iter().map(|i| json!({ "text": i.text, "done": i.done == Some(true) })).collect();
                    json!({ "type": "checklist", "items": items })
                } else if chunk[0].numbered {
                    json!({ "type": "text", "text": chunk.iter().map(|i| i.text.as_str()).collect::<Vec<_>>().join("\n") })
                } else {
                    json!({ "type": "list", "items": chunk.iter().map(|i| &i.text).collect::<Vec<_>>() })
                });
            }
        }
    }

    fn end_row(&mut self) {
        let cells = std::mem::take(&mut self.row);
        match cells.as_slice() {
            [left, right] if !left.is_empty() && right.chars().count() <= 200 => {
                let row = json!({ "left": left, "right": right });
                match self.blocks.last_mut().filter(|b| b["type"] == "rows").and_then(|b| b["rows"].as_array_mut()) {
                    Some(rows) if rows.len() < MAX_ITEMS => rows.push(row),
                    _ => self.blocks.push(json!({ "type": "rows", "rows": [row] })),
                }
            }
            cells => {
                let text = cells.iter().filter(|c| !c.is_empty()).cloned().collect::<Vec<_>>().join(" · ");
                if !text.is_empty() {
                    self.blocks.push(json!({ "type": "text", "text": text }));
                }
            }
        }
    }
}

fn markdown_blocks(markdown: &str) -> Vec<Value> {
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut b = Builder::default();
    for event in Parser::new_ext(markdown, options) {
        match event {
            Event::Text(t) | Event::Code(t) | Event::Html(t) | Event::InlineHtml(t) => b.text.push_str(&t),
            Event::SoftBreak => b.text.push(' '),
            Event::HardBreak => b.text.push('\n'),
            Event::Rule => b.blocks.push(json!({ "type": "divider" })),
            Event::TaskListMarker(done) => b.done = Some(done),
            Event::Start(Tag::List(first)) => {
                b.end_item();
                b.lists.push(first);
            }
            Event::End(TagEnd::List(_)) => {
                b.lists.pop();
                if b.lists.is_empty() {
                    b.end_list();
                }
            }
            Event::End(TagEnd::Item) => b.end_item(),
            Event::End(TagEnd::TableCell) => {
                let cell = b.take().unwrap_or_default();
                b.row.push(cell);
            }
            Event::End(TagEnd::TableRow | TagEnd::TableHead) => b.end_row(),
            Event::End(TagEnd::Heading(level)) => {
                if let Some(text) = b.take() {
                    b.blocks.push(if level <= HeadingLevel::H2 {
                        json!({ "type": "heading", "text": clip(&text, 500) })
                    } else {
                        json!({ "type": "text", "text": text, "bold": true })
                    });
                }
            }
            Event::End(TagEnd::Paragraph | TagEnd::CodeBlock | TagEnd::HtmlBlock) => b.end_paragraph(),
            _ => {}
        }
    }
    if b.blocks.len() > MAX_BODY_BLOCKS {
        // Hundreds of one-word paragraphs: print them as they were written.
        return vec![json!({ "type": "text", "text": markdown.trim() })];
    }
    b.blocks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_becomes_what_paper_can_show() {
        let md = "Two meetings, then **quiet**. See [the PR](https://x.example/1) and [[#95]].\n\n## Today\n\n\
                  | | |\n|---|---|\n| Platform catch-up | 09:30 |\n| Lunch with `Ana` | 13:00 |\n\n\
                  ### Top\n\n- [ ] Approve the PR\n- [x] Pay rent\n\n- one\n  - nested\n\n1. first\n2. second\n\n---\n";
        assert_eq!(
            Value::Array(markdown_blocks(md)),
            json!([
                { "type": "text", "text": "Two meetings, then quiet. See the PR and #95." },
                { "type": "heading", "text": "Today" },
                { "type": "rows", "rows": [{ "left": "Platform catch-up", "right": "09:30" }, { "left": "Lunch with Ana", "right": "13:00" }] },
                { "type": "text", "text": "Top", "bold": true },
                { "type": "checklist", "items": [{ "text": "Approve the PR", "done": false }, { "text": "Pay rent", "done": true }] },
                { "type": "list", "items": ["one", "– nested"] },
                { "type": "text", "text": "1. first\n2. second" },
                { "type": "divider" },
            ])
        );
    }

    #[test]
    fn odd_markdown_never_makes_a_ticket_the_service_refuses() {
        assert!(markdown_blocks("").is_empty());
        assert!(markdown_blocks("- \n- \n").is_empty(), "empty items aren't sent");
        assert_eq!(markdown_blocks(&"a\n\n".repeat(300)).len(), 1);
        let long = markdown_blocks(&"- a\n".repeat(250));
        assert_eq!(long.iter().map(|b| b["items"].as_array().unwrap().len()).collect::<Vec<_>>(), [100, 100, 50]);
        assert_eq!(plain("[[#x]] [[#12]] [[#"), "[[#x]] #12 [[#");
    }
}
