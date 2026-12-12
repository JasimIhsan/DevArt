# DevArt diagrams in Markdown

This page shows a DevArt diagram inside a Markdown file. The picture below is drawn live from the diagram in DevArt, so when the diagram changes, this page shows the change within about a minute. Nothing in this file needs editing.

Markdown can only show a picture, so the picture has no buttons. For pan, zoom and full screen, click the diagram or use the link under it.

[![How a DevArt diagram reaches a Markdown file](https://cjqqnlwxmvyszyxuhmko.supabase.co/functions/v1/embed/8405f63d-1818-4f48-9f38-e9e54f37d7fe.svg)](https://devart.jasimihsan.in/f/8405f63d-1818-4f48-9f38-e9e54f37d7fe)

**[Open the interactive view: pan, zoom, full screen ↗](https://devart.jasimihsan.in/e/8405f63d-1818-4f48-9f38-e9e54f37d7fe)**

## How it works

1. You ask Claude for a diagram in a document. Claude creates it through the DevArt MCP server instead of writing a Mermaid block.
2. The diagram's link is set to **anyone with the link can view**. Only the owner can edit it.
3. Claude pastes a Markdown image that links to the diagram. The image comes from DevArt every time the page loads.
4. A reader who wants to edit presses **Request edit access** in DevArt. The owner gets a notification and approves or declines it from the bell.

## Light mode

The image is dark by default. For a light image, add `?theme=light` to the image address:

```markdown
[![How a DevArt diagram reaches a Markdown file](https://cjqqnlwxmvyszyxuhmko.supabase.co/functions/v1/embed/8405f63d-1818-4f48-9f38-e9e54f37d7fe.svg?theme=light)](https://devart.jasimihsan.in/f/8405f63d-1818-4f48-9f38-e9e54f37d7fe)
```

## Interactive version

If your Markdown viewer allows embedded pages (MDX, Docusaurus, Obsidian and some previews do; GitHub does not), the diagram below has the zoom, fit and full-screen buttons right in the page. Where it isn't allowed, this section is blank or shows only a link.

<iframe src="https://devart.jasimihsan.in/e/8405f63d-1818-4f48-9f38-e9e54f37d7fe" title="How a DevArt diagram reaches a Markdown file" width="100%" height="520" style="border:1px solid #2e333c;border-radius:8px" allowfullscreen></iframe>

To embed it somewhere else, paste:

```html
<iframe src="https://devart.jasimihsan.in/e/8405f63d-1818-4f48-9f38-e9e54f37d7fe" title="How a DevArt diagram reaches a Markdown file" width="100%" height="480" style="border:1px solid #2e333c;border-radius:8px" allowfullscreen></iframe>
```
