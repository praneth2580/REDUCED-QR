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

## How an RQR code works

1. **Compress:** the text is Huffman-coded. Unicode, including emoji, is supported.
2. **Frame:** a small header records the grid size and the Huffman table.
3. **Protect (format v2):** the bytes are split into Reed-Solomon blocks of up to 255 bytes. At least 25% of every block is parity, and all spare space in the grid also becomes parity. Blocks are interleaved, so one smudge is shared across all of them. A 12-byte meta block (version and data length, with its own parity) is stored at both ends of the code.
4. **Draw:** every 6 bits become one cell colour (4 levels per RGB channel). Coloured corner markers (red, blue, green and black) let the decoder find the code, its orientation and its grid size: 21, 33, 41, 57, 73, 97 or 129 cells.

The decoder corrects perspective and rotation, white-balances dim or tinted photos, and samples each cell. It learns where the camera put each colour level directly from the data cells, so phone tone curves and exposure do not throw it off. It then repairs damaged bytes. It then re-encodes the result to confirm it matches what was scanned. Codes made with the older v1 format (repeated backup copies instead of Reed-Solomon) still decode.

The code lives in [`src/encoders/rqr/`](src/encoders/rqr/): `v1.encoder.ts`, `v1.decoder.ts`, `ecc.ts` (block layout) and `reedsolomon.ts`.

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

This runs the Vitest suites for Huffman coding, Reed-Solomon, scanner lock rules, and end-to-end RQR encode/decode. The end-to-end tests cover rotation, blur, noise, tinted lighting, damaged cells, and old v1 codes. They also use synthetic phone photos with perspective tilt, warm light, a dark desk, coloured clutter, and video-style 4:2:0 colour.

To deploy the application to GitHub Pages, run:

```bash
npm run deploy
```