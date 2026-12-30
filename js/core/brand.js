// @ts-check
/**
 * Centralized Brand & Theme Configuration
 *
 * Edit this file (alongside `css/tokens.css`, `index.html`, and `public/`)
 * to rebrand Sonata for your own music ministry, studio, or product.
 */
export const BRAND_CONFIG = {
  id: "sonata",
  name: "Sonata",
  version: "7.11.0",
  origin: "https://sonata.jethrofrane.xyz",
  tagline: "Chord charts, setlists and music tools for gigs, practice, lessons and worship teams.",
  logo: {
    svg: "/icons/icon.svg",
    icon: "/icons/icon-192.png",
    icon512: "/icons/icon-512.png",
    maskableIcon: "/icons/icon-maskable-512.png",
    favicon: "/favicon.ico"
  },
  colors: {
    accent: "#3b5bdb",
    accentDark: "#8fa3f7",
    backgroundLight: "#f4f5f7",
    backgroundDark: "#131519",
    surfaceLight: "#ffffff",
    surfaceDark: "#1a1d22"
  },
  copy: {
    heroTitle: "Sonata",
    heroSubtitle: "Offline-first chord charts, setlists, and stage tools.",
    footerNote: "Works offline. No account required."
  }
};
