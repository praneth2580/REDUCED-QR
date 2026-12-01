/** Example messages for the live comparison. All original text. */
export const SAMPLES = {
  url: 'https://example.com/products/12345?ref=qr',
  wifi: 'WIFI:T:WPA;S:Corner Cafe Guest;P:espresso-and-croissants-2024;;',
  contact:
    'BEGIN:VCARD\nVERSION:3.0\nN:Rivera;Sam\nFN:Sam Rivera\nORG:Northwind Studio\nTITLE:Product Designer\nTEL:+1-555-0142\nEMAIL:sam.rivera@example.com\nURL:https://example.com/sam\nEND:VCARD',
  paragraph:
    'Colour codes store more than black and white ones because every cell can be one of eight colours instead of two. ' +
    'That means three bits per cell rather than one, so the same message needs far fewer cells. ' +
    'Error correction spreads repair data across the whole code, so a smudge, a fold or a patch of glare can be repaired ' +
    'without losing anything. Everything happens on your own device: the code is drawn in your browser and read by your camera.',
};

/** Long English sample used for the capacity chart (prefixes of it are measured). */
export const LONG_SAMPLE = (
  'Printed codes connect paper to the web: a poster links to a ticket page, a parcel label carries its delivery ' +
  'details, a menu opens in one tap. The more a code can hold, the more useful it becomes — whole contact cards, ' +
  'event details, product manuals, or short documents that work without any network at all. Black and white codes ' +
  'carry one bit per cell, so long messages grow quickly into large, dense squares that are hard to print small and ' +
  'hard for cameras to resolve. Colour lifts that limit: with eight colours each cell carries three bits, and good ' +
  'error correction keeps the code readable when light, angle or print quality are less than perfect. '
).repeat(30);

export const PRESETS: Array<{ id: keyof typeof SAMPLES | 'long'; label: string; text: string }> = [
  { id: 'url', label: 'Link', text: SAMPLES.url },
  { id: 'wifi', label: 'Wi-Fi', text: SAMPLES.wifi },
  { id: 'contact', label: 'Contact card', text: SAMPLES.contact },
  { id: 'paragraph', label: 'Paragraph', text: SAMPLES.paragraph },
  { id: 'long', label: 'Beyond QR', text: LONG_SAMPLE.slice(0, 2600) },
];
