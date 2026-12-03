# ZPS-OMS Asset and Branding Notes v0.2

## Zambia Police Service crest

- Asset filename: `assets/zambia-police-service-crest.png`
- Provenance: supplied directly by the user in this conversation.
- Source dimensions: 339 × 197 pixels, PNG with alpha channel.
- Use: shared application shell crest, always placed inside a light/white container for contrast.
- Treatment: unchanged. Preserve original colours, symbol, lettering, proportions and edge detail. Use `object-fit: contain`; never stretch, crop, recolour, trace, redraw, vectorise or recreate.

## Website and web-app icons

- Browser tab, bookmarks, phone home screen and the installed web app use the crest itself: `src/app/icon.tsx` (32, 192 and 512 px), `src/app/apple-icon.tsx` (180 px), `/favicon.ico` and the web app manifest (`src/app/manifest.ts`).
- They are generated from the approved file at build time (`src/server/lib/app-icon.tsx`): the PNG is embedded byte-for-byte, scaled to fit ("contain") at its own 339:197 proportions and centred on a white square. Nothing is stretched, cropped, recoloured, traced or redrawn.
- At 32 px the crest is necessarily small. A simplified mark for very small sizes would need the Service's approval (see Production approval).

## Institutional colour sequence

The user specifies green at the top, white in the middle and blue at the bottom. The prototype applies this as a narrow horizontal band at the very top of each screen. The exact hex values are provisional design choices and not claimed to be official standards.

## Production approval

The Service should provide or confirm the approved master artwork, file format, minimum size, safe area, use on light/dark surfaces, colour standards and permission requirements before institutional publication or production use. Do not assume that an uploaded image automatically grants institutional trademark or publication rights.
