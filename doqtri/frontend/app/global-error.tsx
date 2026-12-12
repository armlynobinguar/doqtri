"use client";

import RootError from "./error";
import "./globals.css";

// The root layout itself failed: this replaces it, so it brings its own
// document, the stylesheet and the dark theme (without the layout's fonts).
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="dark h-full antialiased [--font-sans:system-ui,sans-serif]">
      <body className="bg-background text-foreground min-h-full">
        <title>Something went wrong · Doqtri</title>
        <RootError {...props} />
      </body>
    </html>
  );
}
