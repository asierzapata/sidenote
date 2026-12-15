//! Markdown to safe HTML. Item bodies come from agents that read untrusted pages, so this
//! is the one place a body becomes HTML, and everything it emits goes through an
//! allowlist sanitizer.
//!
//! - Raw HTML in the markdown is shown as text, never parsed.
//! - Remote images become a link ("Image from host"), so opening an item never contacts
//!   another server.
//! - Links may only be http, https or mailto, and open in a new tab without a referrer.

use std::borrow::Cow;
use std::collections::HashSet;

use pulldown_cmark::{CowStr, Event, Options, Parser, Tag, TagEnd, html};

fn is_local_attachment(url: &str) -> bool {
    url.strip_prefix("/api/v1/attachments/att_")
        .is_some_and(|hex| !hex.is_empty() && hex.chars().all(|c| c.is_ascii_hexdigit()))
}

pub fn render(markdown: &str) -> String {
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_GFM;

    let mut events = Vec::new();
    let mut parser = Parser::new_ext(markdown, options);
    let mut in_code_block = 0usize;
    let mut in_link = 0usize;
    let mut pending_text = String::new();

    while let Some(event) = parser.next() {
        match event {
            Event::Text(text) if in_code_block == 0 && in_link == 0 => {
                pending_text.push_str(&text);
            }
            other => {
                flush_text_with_entry_refs(&mut events, &mut pending_text);
                match other {
                    Event::Html(raw) | Event::InlineHtml(raw) => events.push(Event::Text(raw)),
                    Event::Start(Tag::CodeBlock(kind)) => {
                        in_code_block += 1;
                        events.push(Event::Start(Tag::CodeBlock(kind)));
                    }
                    Event::End(TagEnd::CodeBlock) => {
                        in_code_block = in_code_block.saturating_sub(1);
                        events.push(Event::End(TagEnd::CodeBlock));
                    }
                    Event::Start(Tag::Link { link_type, dest_url, title, id }) => {
                        in_link += 1;
                        events.push(Event::Start(Tag::Link { link_type, dest_url, title, id }));
                    }
                    Event::End(TagEnd::Link) => {
                        in_link = in_link.saturating_sub(1);
                        events.push(Event::End(TagEnd::Link));
                    }
                    Event::Start(Tag::Image { link_type, dest_url, .. }) => {
                        let mut alt = String::new();
                        for inner in parser.by_ref() {
                            match inner {
                                Event::End(TagEnd::Image) => break,
                                Event::Text(t) | Event::Code(t) => alt.push_str(&t),
                                _ => {}
                            }
                        }
                        if is_local_attachment(&dest_url) {
                            events.push(Event::Start(Tag::Image {
                                link_type,
                                dest_url,
                                title: "".into(),
                                id: "".into(),
                            }));
                            if !alt.is_empty() {
                                events.push(Event::Text(alt.into()));
                            }
                            events.push(Event::End(TagEnd::Image));
                        } else {
                            events.extend(image_as_link(dest_url));
                        }
                    }
                    ev => events.push(ev),
                }
            }
        }
    }
    flush_text_with_entry_refs(&mut events, &mut pending_text);

    let mut unsafe_html = String::with_capacity(markdown.len() * 3 / 2);
    html::push_html(&mut unsafe_html, events.into_iter());
    // The sanitizer prefixes every id with `fn-` so a body can't reuse the app's ids.
    // In-page links (footnotes) are prefixed to match.
    let html = align_as_class(&unsafe_html).replace("href=\"#", "href=\"#fn-");
    let cleaned = sanitizer().clean(&html).to_string();
    strip_target_on_internal_links(&cleaned)
}

/// Replaces `[[#123]]` in coalesced plain text with internal entry links.
fn flush_text_with_entry_refs<'a>(events: &mut Vec<Event<'a>>, pending: &mut String) {
    if pending.is_empty() {
        return;
    }
    let text = std::mem::take(pending);
    let mut rest = text.as_str();
    let mut plain = String::new();

    while let Some(idx) = rest.find("[[#") {
        plain.push_str(&rest[..idx]);
        let after_prefix = &rest[idx + 3..];
        let digits_len = after_prefix.bytes().take_while(|b| b.is_ascii_digit()).count();
        if digits_len > 0 && after_prefix[digits_len..].starts_with("]]") {
            let digits = &after_prefix[..digits_len];
            if digits.parse::<i64>().is_ok_and(|id| id > 0) {
                if !plain.is_empty() {
                    events.push(Event::Text(std::mem::take(&mut plain).into()));
                }
                events.push(Event::Html(
                    format!("<a href=\"/entries/{digits}\" class=\"entry-ref\" data-entry-id=\"{digits}\">#{digits}</a>")
                        .into(),
                ));
                rest = &after_prefix[digits_len + 2..];
                continue;
            }
        }
        plain.push_str("[[#");
        rest = after_prefix;
    }
    plain.push_str(rest);
    if !plain.is_empty() {
        events.push(Event::Text(plain.into()));
    }
}

/// Internal `/entries/...` links navigate in-app rather than opening a new tab.
fn strip_target_on_internal_links(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(start) = rest.find("<a ") {
        out.push_str(&rest[..start]);
        let tag_rest = &rest[start..];
        if let Some(end) = tag_rest.find('>') {
            let tag = &tag_rest[..=end];
            if tag.contains("href=\"/entries/") {
                let cleaned = tag
                    .replace(" target=\"_blank\"", "")
                    .replace(" rel=\"noopener noreferrer nofollow\"", "");
                out.push_str(&cleaned);
            } else {
                out.push_str(tag);
            }
            rest = &tag_rest[end + 1..];
        } else {
            out.push_str(tag_rest);
            rest = "";
        }
    }
    out.push_str(rest);
    out
}

/// pulldown-cmark aligns table cells with an inline style, which the CSP blocks and the
/// sanitizer would drop. Its output is fixed text, so swap it for a class.
fn align_as_class(html: &str) -> String {
    let mut out = html.to_string();
    for cell in ["th", "td"] {
        for align in ["left", "center", "right"] {
            out = out.replace(
                &format!("<{cell} style=\"text-align: {align}\">"),
                &format!("<{cell} class=\"align-{align}\">"),
            );
        }
    }
    out
}

fn image_as_link(url: CowStr<'_>) -> Vec<Event<'static>> {
    let url = url.into_string();
    let label = match host_of(&url) {
        Some(host) => format!("Image from {host}"),
        None => "Image".to_string(),
    };
    vec![
        Event::Start(Tag::Link {
            link_type: pulldown_cmark::LinkType::Inline,
            dest_url: url.into(),
            title: "".into(),
            id: "".into(),
        }),
        Event::Text(label.into()),
        Event::End(TagEnd::Link),
    ]
}

fn host_of(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.is_empty()).then_some(host)
}

fn sanitizer() -> ammonia::Builder<'static> {
    let tags: HashSet<&str> = [
        "a", "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "del", "code",
        "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "sup",
        "div", "input", "img",
    ]
    .into_iter()
    .collect();

    let mut builder = ammonia::Builder::empty();
    builder
        .tags(tags)
        .url_schemes(["http", "https", "mailto"].into_iter().collect())
        .link_rel(Some("noopener noreferrer nofollow"))
        .add_tag_attributes("a", ["href", "data-entry-id"])
        .add_tag_attributes("img", ["src", "alt", "loading"])
        .add_tag_attributes("ol", ["start"])
        .add_tag_attributes("input", ["type", "checked", "disabled"])
        .add_tag_attributes("div", ["id"])
        .add_tag_attributes("sup", ["id"])
        .add_allowed_classes("a", ["entry-ref"])
        .add_allowed_classes("blockquote", [
            "markdown-alert-note",
            "markdown-alert-tip",
            "markdown-alert-important",
            "markdown-alert-warning",
            "markdown-alert-caution",
        ])
        .add_allowed_classes("div", ["footnote-definition"])
        .add_allowed_classes("th", ["align-left", "align-center", "align-right"])
        .add_allowed_classes("td", ["align-left", "align-center", "align-right"])
        .add_allowed_classes("sup", ["footnote-reference", "footnote-definition-label"])
        .set_tag_attribute_value("a", "target", "_blank")
        .set_tag_attribute_value("img", "loading", "lazy")
        .attribute_filter(|element, attribute, value| match (element, attribute) {
            ("img", "src") => is_local_attachment(value).then(|| Cow::Borrowed(value)),
            ("a", "data-entry-id") => {
                (!value.is_empty() && value.chars().all(|c| c.is_ascii_digit())).then(|| Cow::Borrowed(value))
            }
            _ => Some(Cow::Borrowed(value)),
        })
        .id_prefix(Some("fn-"));
    builder
}

#[cfg(test)]
mod tests {
    use super::render;

    fn assert_absent(html: &str, needles: &[&str]) {
        for needle in needles {
            assert!(!html.to_lowercase().contains(needle), "found {needle:?} in {html}");
        }
    }

    #[test]
    fn script_tags_are_shown_as_text_never_run() {
        let html = render("Hello <script>alert(1)</script>\n\n<script>\nalert(2)\n</script>");
        assert_absent(&html, &["<script"]);
        assert!(html.contains("&lt;script&gt;"));
    }

    #[test]
    fn raw_html_with_event_handlers_is_escaped() {
        let html = render("<img src=x onerror=alert(1)>\n\n<div onclick=\"x()\">hi</div>\n\n<a href=\"javascript:alert(1)\">x</a>");
        assert_absent(&html, &["<img", "<div onclick", "<a href=\"javascript"]);
    }

    #[test]
    fn iframes_svg_and_styles_never_survive() {
        let html = render("<iframe src=\"https://evil.test\"></iframe>\n\n<svg><script>alert(1)</script></svg>\n\n<style>body{display:none}</style>");
        assert_absent(&html, &["<iframe", "<svg", "<style", "<script"]);
    }

    #[test]
    fn javascript_and_data_links_lose_their_href() {
        let html = render("[click](javascript:alert(1)) [data](data:text/html;base64,PHNjcmlwdD4=) [vb](vbscript:x)");
        assert_absent(&html, &["javascript:", "data:text", "vbscript:"]);
        assert!(html.contains("click"));
    }

    #[test]
    fn remote_images_become_links_and_are_never_loaded() {
        let html = render("![a chart](https://tracker.example/pixel.png?u=1)");
        assert_absent(&html, &["<img"]);
        assert!(html.contains("Image from tracker.example"), "{html}");
        assert!(html.contains("href=\"https://tracker.example/pixel.png?u=1\""));
    }

    #[test]
    fn data_url_images_are_not_rendered() {
        let html = render("![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)");
        assert_absent(&html, &["<img", "data:image"]);
    }

    #[test]
    fn table_alignment_becomes_a_class_and_styles_never_survive() {
        let html = render("| a | n |\n|---|--:|\n| x | 1 |\n\n<td style=\"color:red\">raw</td>");
        assert!(html.contains("<td class=\"align-right\">1</td>"), "{html}");
        assert_absent(&html, &["<td style", "<th style"]);
        assert!(html.contains("&lt;td style="), "raw HTML is shown as text: {html}");
    }

    #[test]
    fn footnote_links_point_at_their_prefixed_ids() {
        let html = render("Text[^a]\n\n[^a]: The note.");
        assert!(html.contains("href=\"#fn-a\""), "{html}");
        assert!(html.contains("id=\"fn-a\""), "{html}");
    }

    #[test]
    fn links_open_in_a_new_tab_without_referrer() {
        let html = render("[docs](https://example.com/a)");
        assert!(html.contains("target=\"_blank\""), "{html}");
        assert!(html.contains("rel=\"noopener noreferrer nofollow\""), "{html}");
    }

    #[test]
    fn reading_features_survive() {
        let md = "# Title\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```rust\nfn main() {}\n```\n\n> [!WARNING]\n> Careful\n\n- [x] done\n\nText[^1]\n\n[^1]: A note.";
        let html = render(md);
        for needle in ["<h1>", "<table>", "<td>1</td>", "<pre><code>fn main() {}", "markdown-alert-warning", "type=\"checkbox\"", "footnote-definition"] {
            assert!(html.contains(needle), "missing {needle:?} in {html}");
        }
    }

    #[test]
    fn local_attachment_images_render_inline_and_remote_stay_links() {
        let md = "![diagram](/api/v1/attachments/att_0123456789abcdef0123456789abcdef)\n\n![remote](https://example.com/pic.png)";
        let html = render(md);
        assert!(html.contains("<img src=\"/api/v1/attachments/att_0123456789abcdef0123456789abcdef\""), "{html}");
        assert!(html.contains("alt=\"diagram\""), "{html}");
        assert!(html.contains("loading=\"lazy\""), "{html}");
        assert!(html.contains("Image from example.com"), "{html}");
        assert!(!html.contains("src=\"https://example.com/pic.png\""), "{html}");
    }

    #[test]
    fn entry_refs_render_as_internal_links_except_in_code() {
        let md = "See [[#42]] and [[#7]], plus [direct](/entries/99), not `[[#10]]` or:\n\n```\n[[#11]]\n```";
        let html = render(md);
        assert!(html.contains("<a href=\"/entries/42\" class=\"entry-ref\" data-entry-id=\"42\">#42</a>"), "{html}");
        assert!(html.contains("<a href=\"/entries/7\" class=\"entry-ref\" data-entry-id=\"7\">#7</a>"), "{html}");
        assert!(html.contains("<a href=\"/entries/99\">direct</a>"), "{html}");
        assert!(!html.contains("target=\"_blank\""), "internal links should not open a new tab: {html}");
        assert!(html.contains("<code>[[#10]]</code>"), "{html}");
        assert!(html.contains("<pre><code>[[#11]]\n</code></pre>"), "{html}");
    }
}
