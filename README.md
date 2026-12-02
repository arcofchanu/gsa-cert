<p align="center">
  <img src="docs/banner.svg" alt="CERTIFICATE → PDF — Gray Swan Arena certificates, exported in one click" width="100%">
</p>

<p align="center">
  <img alt="Manifest V3" src="https://img.shields.io/badge/manifest-v3-d4ff00?style=for-the-badge&labelColor=0b0d0c">
  <img alt="Edge, Chrome, Brave" src="https://img.shields.io/badge/edge%20%C2%B7%20chrome%20%C2%B7%20brave-ready-d4ff00?style=for-the-badge&labelColor=0b0d0c">
  <img alt="Version 1.6.2" src="https://img.shields.io/badge/version-1.6.2-d4ff00?style=for-the-badge&labelColor=0b0d0c">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-d4ff00?style=for-the-badge&labelColor=0b0d0c">
</p>

<p align="center">
  <b>Open a certificate&nbsp;→&nbsp;click once&nbsp;→&nbsp;get a crisp, watermarked, A4 PDF.</b><br>
  <sub>No servers · no uploads · no libraries · just your browser</sub>
</p>

<p align="center">
  <a href="#-features">Features</a> ·
  <a href="#-install-in-60-seconds">Install</a> ·
  <a href="#-use-it">Use it</a> ·
  <a href="#-settings">Settings</a> ·
  <a href="#-troubleshooting">Troubleshooting</a> ·
  <a href="#-under-the-hood">Under the hood</a>
</p>

---

## ✦ Features

<table>
<tr>
<td width="50%" valign="top">

**🎯 Finds it for you**<br>
Click **View** on Gray Swan Arena, hit the button — the certificate is detected in the popup, a new tab, an image or an embedded PDF.

</td>
<td width="50%" valign="top">

**🖱️ Or point at it**<br>
**Select it myself** puts a glowing lime box under your mouse. Grow / shrink it with <kbd>↑</kbd> <kbd>↓</kbd>, click to save.

</td>
</tr>
<tr>
<td valign="top">

**📐 Portrait layout**<br>
Certificate on top, the details panel (Scenarios · Models broken · Type · Issued · ID) redrawn full-width underneath, on an A4 page.

</td>
<td valign="top">

**🔍 ~300 dpi, not upscaled**<br>
The certificate is re-rendered at high resolution, so text and lines stay razor-sharp when you zoom or print.

</td>
</tr>
<tr>
<td valign="top">

**💧 Watermark that looks the part**<br>
Gray Swan logo header, faint diagonal `GRAY SWAN ARENA • ID` pattern, grid, lime corner brackets, footer with ID and export date.

</td>
<td valign="top">

**🧭 Zoom-proof**<br>
Works at 90 %, 125 %, any zoom or display scale. If the popup is too short to show the whole certificate, the tab zooms out for a moment and back.

</td>
</tr>
<tr>
<td valign="top">

**📄 Real PDFs stay real**<br>
If the site hands you an actual PDF file, you get that file byte-for-byte — no re-rendering, no watermark.

</td>
<td valign="top">

**🔒 100 % local**<br>
Nothing is uploaded anywhere. The PDF is built inside your browser by a tiny built-in writer.

</td>
</tr>
</table>

---

## 🖼️ What you get

<table>
<tr>
<td width="66%" align="center"><img src="docs/layout.svg" alt="Layout of the exported A4 page: header with Gray Swan logo, the certificate, the details panel, footer, faint diagonal pattern"></td>
<td width="34%" align="center"><img src="docs/popup.png" alt="The extension popup in black and lime" width="270"><br><sub>the popup</sub></td>
</tr>
</table>

---

## ⚡ Install in 60 seconds

> [!NOTE]
> It's an unpacked extension — no store needed. Works in **Microsoft Edge**, **Google Chrome**, **Brave** and other Chromium browsers.

1. Open your extensions page: `edge://extensions` · `chrome://extensions` · `brave://extensions`
2. Flip on **Developer mode**
3. Click **Load unpacked** → choose this folder: `E:\gsa pdf\gsa-certificate-pdf`
4. Click the 🧩 puzzle icon in the toolbar → **pin** *GSA Certificate to PDF*

Open the popup — the footer should read **`v1.6.2`**. ✅

---

## 🚀 Use it

### ⭐ Select it myself — *preferred*

1. On Gray Swan Arena, click **View** on a certificate.
2. Open the extension → **Select it myself (preferred)**.
3. Hover the certificate — a lime box follows your mouse.

| Key | Does |
|:---:|---|
| *hover* | highlight what's under the mouse |
| <kbd>↑</kbd> | grow the box to the parent element |
| <kbd>↓</kbd> | shrink it back |
| *click* / <kbd>Enter</kbd> | save as PDF |
| <kbd>Esc</kbd> | cancel |

Clicks are swallowed while you're selecting, so the site's popup won't close under you.

### ⚡ One-click

Open the extension → **Save certificate as PDF** — or skip the popup entirely with
<kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd>.

The PDF lands in your **Downloads** folder and a small toast in the corner confirms it.

---

## 🎛️ Settings

| Setting | Options | Default |
|---|---|:---:|
| **File name** | anything — `.pdf` is added for you, duplicates become `name (1).pdf` | `GSA-Certificate` |
| **Layout** | **Portrait** — certificate + details below, A4 · **Certificate only** — just the certificate | Portrait |
| **Watermark** | logo header, diagonal pattern, frame, footer — or a clean page | on |
| **Ask where to save** | show the *Save as* dialog every time | off |

The watermark's accent colour is picked from the certificate itself (lime on Gray Swan), and the logo is the one in the site's navigation bar — never the emblem printed on the certificate.

---

## 🧩 What it handles

| The certificate shows up as… | You get |
|---|---|
| 📄 a PDF in the popup or a new tab | the original PDF, untouched |
| 🖼️ an image in the popup or a new tab | the full-resolution image as a PDF |
| 🧱 an HTML/CSS certificate, or an image with your name drawn on top | a ~300 dpi capture of exactly that box, laid out on the page |

---

## 🛟 Troubleshooting

<details>
<summary><b>The PDF looks like an older version (e.g. no watermark)</b></summary>
<br>

The browser is still running old code. On the extensions page click the **reload ↻** button on the card, then check the popup footer says **`v1.6.2`**. If it doesn't, another copy is loaded — remove it and **Load unpacked** this folder again.
</details>

<details>
<summary><b>It saved the wrong part of the page</b></summary>
<br>

Use **Select it myself** and pick the certificate box; <kbd>↑</kbd> grows the selection if you landed on something inside it.
</details>

<details>
<summary><b>A "…started debugging this browser" bar flashed</b></summary>
<br>

That's normal — it's how the extension takes the high-resolution screenshot. It disappears by itself after about a second.
</details>

<details>
<summary><b>The tab zoomed out for a moment</b></summary>
<br>

The certificate didn't fully fit inside the site's popup, so the tab zoomed out until it did, captured it, and restored your zoom. Only that tab is affected.
</details>

<details>
<summary><b>"Couldn't find a certificate on this page"</b></summary>
<br>

Click **View** first so the certificate is on screen. Browser pages like `edge://…` or the extension stores can't be captured by any extension.
</details>

---

## 🔬 Under the hood

```mermaid
%%{init: {"theme":"base","themeVariables":{"primaryColor":"#171b18","primaryTextColor":"#e8ece9","primaryBorderColor":"#d4ff00","lineColor":"#d4ff00","secondaryColor":"#0f1210","tertiaryColor":"#0f1210","fontFamily":"monospace"}}}%%
flowchart LR
  A([Click View]) --> B{What is it?}
  B -- real PDF --> C[Download original]
  B -- image --> D[Full-res image]
  B -- HTML / popup --> E[High-res screenshot<br/>of just that box]
  E --> F[Details panel<br/>redrawn full-width]
  D --> G[Lay out A4 page<br/>+ watermark]
  F --> G
  G --> H[Built-in PDF writer]
  C --> I[(Downloads)]
  H --> I
```

<details>
<summary><b>Permissions — and why each one is needed</b></summary>
<br>

| Permission | Used for |
|---|---|
| `activeTab` | only touches the tab you clicked the extension on, nothing else |
| `scripting` | find the certificate and run the picker on that page |
| `debugger` | take the sharp, high-resolution screenshot of exactly the certificate |
| `downloads` | save the PDF |
| `offscreen` | build the PDF in the background |
| `storage` | remember your file name and settings |

No analytics, no tracking, no remote code. The only things ever fetched are files the page itself is already showing you (the certificate or the site logo), using your existing login.
</details>

<details>
<summary><b>Project layout</b></summary>
<br>

```text
gsa-certificate-pdf/
├── manifest.json         Manifest V3
├── background.js         capture → page → PDF → download
├── content.js            finds the certificate, picker, toasts, logo
├── offscreen.html / .js  page designer: layout, watermark, colours
├── pdf.js                ~100-line dependency-free PDF writer
├── popup.html / .css /.js  the black & lime popup
├── icons/                toolbar icons
└── docs/                 README artwork
```
</details>

<details>
<summary><b>Changelog</b></summary>
<br>

| Version | What changed |
|:---:|---|
| **1.6.2** | Big background logo removed — the logo now appears only in the header |
| 1.6.1 | "Select it myself" marked *(preferred)* |
| 1.6.0 | Watermark uses Gray Swan's own logo from the site's navigation bar |
| 1.5.0 | Sharp logo when selecting the certificate manually |
| 1.4.0 | Black & lime redesign — popup, icon, picker, toasts |
| 1.3.0 | Tall popups handled by zooming the tab to fit · version shown in popup |
| 1.2.0 | Watermark: header, pattern, frame, footer |
| 1.1.0 | Portrait layout with details below · browser-zoom fix |
| 1.0.0 | First release |
</details>

---

<p align="center">
  <img src="icons/icon48.png" width="32" alt=""><br>
  <sub>Made for Gray Swan Arena players · unofficial, not affiliated with Gray Swan AI</sub>
</p>
