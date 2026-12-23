---
name: "Parallax"
description: "Deep-ocean tactical analytics design system pairing abyssal navy surfaces, Portuguese azulejo cobalt accents, and seafoam mint interactive telemetry."
---

## Overview

Parallax is a client-side tactical match analysis tool for competitive FPS teams, built around a calm, high-precision deep-ocean aesthetic inspired by the underwater domed city of Pearl. The interface pairs abyssal navy surfaces with crisp seafoam mint actions and subtle azulejo cobalt geometry, keeping focus on live telemetry, match parsing progress, and spatial Operator analytics without visual noise.

- **Style:** Modern tactical minimalism with tonal surface layering, crisp 1px borders, and high-contrast tabular data readouts.
- **Polarity:** Dark-first interface using deep ocean navies (never pure `#000000`) to prevent text halation and preserve atmospheric depth.

## Colors

The palette is anchored in abyssal ocean navy (`#031523`) and seafoam mint (`#6FE6C8`), accented by azulejo cobalt (`#0E497B`) and warm amber (`#FFC87B`) for secondary highlights. Semantic status colors are reserved strictly for pipeline state (`complete`, `in-progress`, `pending`, `error`).

```yaml
colors:
  light:
    primary: "#006B58"
    on-primary: "#FFFFFF"
    primary-container: "#6FE6C8"
    on-primary-container: "#006654"
    secondary: "#2F6194"
    on-secondary: "#FFFFFF"
    secondary-container: "#96C4FE"
    on-secondary-container: "#1B5183"
    tertiary: "#7F5613"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#FFC87B"
    on-tertiary-container: "#79520E"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F7F9FF"
    on-background: "#0B1D2B"
    surface: "#F7F9FF"
    surface-dim: "#CADCF0"
    surface-bright: "#F7F9FF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#EDF4FF"
    surface-container: "#E2EFFF"
    surface-container-high: "#D8EAFE"
    surface-container-highest: "#D3E4F8"
    on-surface: "#0B1D2B"
    surface-variant: "#D8E6DF"
    on-surface-variant: "#3D4945"
    outline: "#6D7A75"
    outline-variant: "#BCCAC4"
    inverse-surface: "#213241"
    inverse-on-surface: "#E7F2FF"
    inverse-primary: "#63DABD"
  dark:
    primary: "#A6FFE6"
    on-primary: "#00382D"
    primary-container: "#6FE6C8"
    on-primary-container: "#006654"
    secondary: "#A0CAFF"
    on-secondary: "#003259"
    secondary-container: "#0E497B"
    on-secondary-container: "#8AB8F1"
    tertiary: "#FFEBD4"
    on-tertiary: "#452B00"
    tertiary-container: "#FFC87B"
    on-tertiary-container: "#79520E"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#031523"
    on-background: "#D3E4F8"
    surface: "#031523"
    surface-dim: "#031523"
    surface-bright: "#2A3B4A"
    surface-container-lowest: "#000F1D"
    surface-container-low: "#0B1D2B"
    surface-container: "#10212F"
    surface-container-high: "#1B2C3A"
    surface-container-highest: "#263646"
    on-surface: "#D3E4F8"
    surface-variant: "#3D4945"
    on-surface-variant: "#BCCAC4"
    outline: "#86948E"
    outline-variant: "#3D4945"
    inverse-surface: "#D3E4F8"
    inverse-on-surface: "#213241"
    inverse-primary: "#006B58"
```

## Typography

**Syne** (Google Fonts substitute for Clash Display) powers the `parallax` brand mark. **Outfit** (Google Fonts substitute for Satoshi) drives hero headlines, page headings, section headings, and large numeric statistics. **Manrope** handles descriptions, button labels, analysis steps, dashboard labels, and secondary information.

```yaml
typography:
  logo:
    fontFamily: "Syne"
    fontSize: 34px
    fontWeight: 600
    lineHeight: 40px
    letterSpacing: -0.6px
  logo-mobile:
    fontFamily: "Syne"
    fontSize: 26px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.4px
  display-lg:
    fontFamily: "Outfit"
    fontSize: 76px
    fontWeight: 900
    lineHeight: 82px
    letterSpacing: -1.8px
  display-lg-mobile:
    fontFamily: "Outfit"
    fontSize: 32px
    fontWeight: 900
    lineHeight: 38px
    letterSpacing: -0.8px
  headline-lg:
    fontFamily: "Outfit"
    fontSize: 54px
    fontWeight: 700
    lineHeight: 60px
    letterSpacing: -1.2px
  headline-lg-mobile:
    fontFamily: "Outfit"
    fontSize: 30px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.6px
  stat-lg:
    fontFamily: "Outfit"
    fontSize: 42px
    fontWeight: 700
    lineHeight: 48px
    letterSpacing: -0.8px
  stat-lg-mobile:
    fontFamily: "Outfit"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Outfit"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.3px
  title-lg:
    fontFamily: "Outfit"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.3px
  title-md:
    fontFamily: "Manrope"
    fontSize: 17px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Manrope"
    fontSize: 20px
    fontWeight: 400
    lineHeight: 28px
    letterSpacing: 0px
  body-step:
    fontFamily: "Manrope"
    fontSize: 17px
    fontWeight: 500
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Manrope"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Manrope"
    fontSize: 17px
    fontWeight: 700
    lineHeight: 22px
    letterSpacing: 0px
  label-md:
    fontFamily: "Manrope"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0.1px
  mono-md:
    fontFamily: "Manrope"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Manrope"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop views (`1280px`) center focused workflows inside a `max-w-5xl` container with generous breathing room, framed by a persistent 28px Portuguese azulejo tile accent strip along the left edge and a minimal 64px top bar. Spacing follows a strict 4px/8px grid.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 32px
```

## Elevation & Depth

Hierarchy relies on tonal surface stepping (`surface` → `surface-container-low` → `surface-container` → `surface-container-high`) paired with crisp 1px `outline-variant` borders. Avoid heavy drop shadows or frosted-glass blur.

## Shapes

Components use clean, disciplined corner radii: compact buttons and badges use `8px` (`DEFAULT`), telemetry cards and step panels use `12px` (`md`), and progress bars/pills use `full`.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp and deterministic, reflecting real-time match indexing. Progress bar updates and step transitions use smooth ease-out curves; interactive buttons respond within 120ms. Respect `prefers-reduced-motion` and animate only `transform`, `opacity`, and color.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  step-advance:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-enter:
    duration: 300ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Direct, analytical, and calm. State exactly what the engine is indexing or what failed without hype or filler.
- **Capitalisation:** Sentence case for headings, buttons, and pipeline steps (`Reading match rounds`, `Cancel & Return`).
- **Numbers:** Always use `tabular-nums` for percentages, round counts, and live counters so digits never jitter during updates.
- **Errors:** Plain-text, actionable error reasons paired with direct recovery actions (`Open File guide`, `Return to Import`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
