// @ts-check
/**
 * Centralized Brand & Theme Configuration
 *
 * Synced directly with `css/tokens.css`, `index.html`, and `public/icons/`.
 */
export const BRAND_CONFIG = {
  id: "sonata",
  name: "Sonata",
  version: "8.3.0",
  origin: "https://sonata.jethrofrane.xyz",
  tagline: "Chord charts, setlists and music tools for gigs, practice, lessons and worship teams.",
  logo: {
    svg: "/icons/icon.svg",
    dynamicSvg: "/icons/icon-dynamic.svg",
    monoSvg: "/icons/icon-mono.svg",
    icon: "/icons/icon-192.png",
    icon512: "/icons/icon-512.png",
    iconLight512: "/icons/icon-light-512.png",
    maskableIcon: "/icons/icon-maskable-512.png",
    ogImage: "/icons/og-image.png",
    favicon: "/favicon.ico"
  },
  colors: {
    accent: "#0D6B5F",
    accentDark: "#4AC7B5",
    chord: "#B4430E",
    chordDark: "#F5AD4C",
    backgroundLight: "#F7F5F0",
    backgroundDark: "#121316",
    surfaceLight: "#FFFFFF",
    surfaceDark: "#191B1F"
  },
  copy: {
    heroTitle: "Sonata",
    heroSubtitle: "Offline-first chord charts, setlists, and stage tools.",
    footerNote: "Works offline. No account required."
  }
};
