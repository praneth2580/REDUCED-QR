import type { ReactNode } from 'react';
import HuffmanDemoUI from '../demos/huffman.ui';
import BasicRLEDemoUI from '../demos/basic_rle.ui';
import DictionaryDemoUI from '../demos/dictionary.ui';
import HuffmanWordDemoUI from '../demos/huffman.word.ui';
import DictionaryGroupDemoUI from '../demos/dictionary.group.ui';
import HuffmanDictionaryDemoUI from '../demos/huffman_dict_group.ui';
import AllInOneDemoUI from '../demos/allinone.ui';
import BitFileSaver from '../pages/bit_file_saver.ui';
import BitFileLoader from '../pages/bit_file_loader.ui';
import QRExtractor from '../demos/qr_extractor.ui';

/** Developer experiments kept from building RQR. Not part of the main product. */
export const LAB_TOOLS: Array<{
  id: string;
  name: string;
  group: string;
  description: string;
  element: ReactNode;
}> = [
  {
    id: 'huffman',
    name: 'Huffman (characters)',
    group: 'Compression',
    description: 'Character-level Huffman coding with its code tree.',
    element: <HuffmanDemoUI />,
  },
  {
    id: 'huffman-word',
    name: 'Huffman (words)',
    group: 'Compression',
    description: 'Huffman coding over whole words.',
    element: <HuffmanWordDemoUI />,
  },
  {
    id: 'rle',
    name: 'Run-length encoding',
    group: 'Compression',
    description: 'Basic RLE on text.',
    element: <BasicRLEDemoUI />,
  },
  {
    id: 'dictionary',
    name: 'Dictionary (words)',
    group: 'Compression',
    description: 'Replace repeated words with dictionary references.',
    element: <DictionaryDemoUI />,
  },
  {
    id: 'dictionary-group',
    name: 'Dictionary (groups)',
    group: 'Compression',
    description: 'Dictionary coding over fixed-size groups.',
    element: <DictionaryGroupDemoUI />,
  },
  {
    id: 'huffman-dictionary-group',
    name: 'Huffman → dictionary',
    group: 'Compression',
    description: 'Huffman output fed into group dictionary coding.',
    element: <HuffmanDictionaryDemoUI />,
  },
  {
    id: 'all-in-one',
    name: 'All in one',
    group: 'Compression',
    description: 'Work-in-progress combined pipeline.',
    element: <AllInOneDemoUI />,
  },
  {
    id: 'bit-file-saver',
    name: 'Text to bit file',
    group: 'Binary',
    description: 'Save compressed text as a packed binary file.',
    element: <BitFileSaver />,
  },
  {
    id: 'bit-file-loader',
    name: 'Bit file to text',
    group: 'Binary',
    description: 'Load a packed binary file back into text.',
    element: <BitFileLoader />,
  },
  {
    id: 'qr-extractor',
    name: 'Code extractor',
    group: 'RQR',
    description: 'Crop an RQR code out of a busy photo and decode just that part.',
    element: <QRExtractor />,
  },
];
