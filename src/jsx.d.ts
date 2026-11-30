import type { DetailedHTMLProps, HTMLAttributes } from 'react';

// Chessground draws pieces as <piece> custom elements; the captured-pieces row and promotion picker reuse that artwork.
declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      piece: DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}
