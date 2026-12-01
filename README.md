![Banner](public/banner.svg)

# RQR

RQR (Reduced QR) is a colour 2D code built in React and TypeScript. Text is compressed with Huffman coding, protected with Reed-Solomon error correction, and stored as coloured cells (6 bits per cell), so it fits more data into a smaller grid than a black-and-white code.

The project also includes interactive demos of the compression algorithms it grew out of.

## Features

| Page | What it does |
|---|---|
| **Home** | Generate an RQR code from text, then download or share it as a PNG. Cells are whole pixels and there is a white margin round the code. Keep the margin when you print or display the code, because it makes the corner markers easy to find. |
| **QR → Image to Text** | Decode an RQR code from an image file. |
| **QR → Live Scan** | Scan an RQR code with the camera (needs HTTPS or localhost). Decoding runs in a background worker. It handles tilted codes and warm or cool lighting, and offers copy, open-link, camera switch and torch where the device supports them. |
| **QR → Qr Extractor** | Drag a box around a code in a busy photo and decode just that part. |
| **Demos** | Huffman (characters and words), RLE, dictionary and dictionary-group compression. |
| **Binary** | Save text to a packed bit file and load it back. |

## How an RQR code works (format v3)

An RQR code is a square grid of 21 to 145 cells per side, in steps of 4, surrounded by a white quiet zone.

1. **Encode the text.** It is converted to UTF-8 and stored in whichever mode is smallest: plain bytes, a built-in compression model for typical text and URLs (no table needed), or canonical Huffman with its own compact table. Any Unicode works, including emoji.
2. **Protect it.** The bytes are split into Reed-Solomon blocks of up to 255 bytes. At least 25% of every block is parity, and any spare space becomes parity too. Blocks are interleaved, so a smudge is shared across all of them. A small meta block (version and data length) is stored at both ends.
3. **Draw it.** Each data cell is one of 8 colours (red, green and blue each fully on or off, so 3 bits per cell). Around the data:
   - **Three finder patterns** in the corners, like QR's: a 3×3 dark core, a light ring and a dark ring. They are found by brightness alone, so coloured light, tone curves and white balance don't affect detection.
   - **Alignment patterns** at QR's positions for codes of 25×25 and up. They correct perspective, lens distortion and curved paper.
   - **Format information:** grid size and palette mode in 15 black and white cells, protected by a BCH code and stored twice.
   - **Palette blocks:** one cell of each of the 8 colours near each corner. The decoder compares data cells against colours measured in the same photo instead of assumed ones.

The decoder binarizes the photo against local brightness and finds the finder patterns from their 1:1:3:1:1 runs. It fits perspective from the finders' edges and the alignment patterns, then reads and checks the format information. It classifies each cell against the palette, refined on the data itself and corrected for blur from neighbouring cells. Finally it repairs damaged bytes with Reed-Solomon.

| File in [`src/encoders/rqr/`](src/encoders/rqr/) | Role |
|---|---|
| `encoder.ts` / `decoder.ts` | Text → grid / photo → text |
| `layout.ts` | Where finders, alignment, format, palette and data cells go |
| `detect.ts` | Binarization, finder and alignment detection, perspective maps |
| `payload.ts` | Plain / built-in model / own-table Huffman encoding |
| `formatInfo.ts` | BCH-protected format information |
| `ecc.ts`, `reedsolomon.ts` | Error-correction layout and codec |
| `render.ts` | Pixel-exact image with a quiet zone |

## Portal

You can access the live portal here: [https://praneth2580.github.io/REDUCED-QR](https://praneth2580.github.io/REDUCED-QR)

## Installation

To run this project locally, you need to have Node.js and npm installed. Then, follow these steps:

1. Clone the repository:
   ```bash
   git clone https://github.com/praneth2580/REDUCED-QR.git
   ```
2. Navigate to the project directory:
   ```bash
   cd REDUCED-QR
   ```
3. Install the dependencies:
   ```bash
   npm install
   ```

## Usage

To start the development server, run the following command:

```bash
npm run dev
```

This will start the application in development mode at `http://localhost:3000/REDUCED-QR/`.

To build the application for production, run:

```bash
npm run build
```

This will create a `dist` folder with the optimized production build.

## Testing

```bash
npm test
```

This runs the Vitest suites for the layout, format information, payload modes, Reed-Solomon, scanner lock rules, and end-to-end encode/decode. The end-to-end tests cover rotation, blur, noise, tinted lighting and damaged cells. They also use synthetic phone photos with perspective tilt, warm light, glare, lens distortion, coloured clutter, video-style 4:2:0 colour, and dense codes.

To deploy the application to GitHub Pages, run:

```bash
npm run deploy
```