# MeraApnaDoc — Frontend Design System

> **Purpose:** This document is the visual and interaction source of truth for the MeraApnaDoc frontend.
>
> **Scope:** Frontend presentation, component styling, responsive behaviour, accessibility, and UI performance. Product behaviour and business rules remain governed by the project documentation in `docs/`.
>
> **Current implementation phase:** UI/UX refinement only. Do not connect backend APIs in this phase.

---

## 1. Design Intent

MeraApnaDoc is a doctor-led healthcare consultation product. Its interface must feel trustworthy, calm, clear, and efficient.

The visual language must serve two different audiences:

- **Patients:** A reassuring, guided experience that makes consultation steps, payments, uploads, prescriptions, and history easy to understand.
- **Doctors:** A professional workspace that makes consultation status, patient information, clinical actions, and account operations easy to scan and manage.

The product must not look like a generic hospital administration template or a generic SaaS dashboard.

### Core principles

1. **Clarity before decoration.** Every visual element must help users understand information or complete an action.
2. **Trust without visual coldness.** Use the brand colours with generous neutral space and readable typography.
3. **Strong hierarchy.** Make page titles, key actions, statuses, and important numbers easy to identify at a glance.
4. **Balanced information density.** Avoid both excessive empty space and overcrowded screens.
5. **Responsive by design.** Adapt layouts to the actual available viewport, including foldable devices and orientation changes.
6. **Performance is a design requirement.** Prefer simple, native, lightweight UI patterns over expensive visual effects.
7. **Consistency across roles.** Patient and doctor experiences share the same brand system, while their information architecture remains role-appropriate.

---

## 2. Source-of-Truth Rules

When implementing a screen or interaction:

1. Read the relevant requirements and workflow in `docs/` before designing its behaviour.
2. Treat the latest confirmed SRS, system flows, and decision log as the source of truth for product behaviour.
3. Do not invent, silently resolve, or visually imply behaviour for pending decisions.
4. Keep unresolved behaviour visibly neutral or clearly marked as pending where a UI representation is required.
5. Do not change business rules to make a screen easier to design.
6. This file governs visual design; it does not override SRS requirements, permissions, state transitions, retention rules, payment rules, or consultation workflows.
7. Do not assume that a frontend role check provides security. Backend authorization will be required during API integration.

If a design requirement conflicts with the project documentation, follow the project documentation and record the UI implication for clarification.

---

## 3. Brand Identity

### 3.1 Brand colours

The logo supplied for MeraApnaDoc establishes two primary brand colours:

| Token | HEX | Purpose |
|---|---|---|
| `brand.teal` | `#33A8B0` | Primary brand colour, primary actions, active navigation, links, focus accents |
| `brand.burgundy` | `#6C2539` | Secondary brand accent, selective emphasis, brand details |

These HEX values are visual working values estimated from the supplied logo artwork. If an original vector logo or official brand palette becomes available, verify and refine the values against that source before final brand sign-off.

### 3.2 Neutral palette

Use a restrained neutral palette so the two brand colours remain recognisable.

| Token | Light theme | Dark theme | Purpose |
|---|---|---|---|
| `surface.canvas` | `#F7F9FA` | `#111719` | Main application background |
| `surface.primary` | `#FFFFFF` | `#192124` | Main cards and panels |
| `surface.secondary` | `#F1F5F6` | `#202A2E` | Secondary panels and subtle grouped areas |
| `surface.elevated` | `#FFFFFF` | `#222D31` | Menus, popovers, dialogs |
| `text.primary` | `#263238` | `#F1F5F6` | Main text |
| `text.secondary` | `#59676C` | `#B3C0C4` | Supporting text |
| `text.muted` | `#748187` | `#8E9DA2` | Hints and low-emphasis metadata |
| `border.default` | `#E2E9EB` | `#344247` | Standard borders and dividers |
| `border.strong` | `#C9D5D8` | `#526168` | Emphasised boundaries |
| `brand.teal` | `#33A8B0` | `#43B8C0` | Brand action and active state |
| `brand.burgundy` | `#6C2539` | `#B66A80` | Secondary brand accent |

Dark-theme brand variants are presentation tokens, not replacements for the logo's official colours. Keep the logo artwork itself unchanged.

### 3.3 Colour usage rules

- Teal is the dominant interactive brand colour.
- Burgundy is a selective secondary accent. Do not use it as a competing primary action colour.
- Use brand colours for meaningful interaction, navigation state, and intentional emphasis—not as decoration on every card.
- Do not introduce arbitrary gradients, neon accents, or unrelated decorative palettes.
- Do not use colour alone to communicate status; pair status colour with text or an icon.
- Maintain readable contrast in both themes. If a brand colour does not meet contrast requirements for a particular text size or surface, use a suitable accessible foreground/background pairing rather than forcing the brand colour.
- Semantic success, warning, error, and information colours may be used only for their functional meaning. Keep them restrained and consistent across themes.

---

## 4. Theme System

**Required themes: Light and Dark.**

### 4.1 Theme behaviour

- Support both light and dark themes throughout the application.
- Provide a clear theme preference control in the appropriate account/settings area.
- Support `system` preference if the existing application architecture makes it practical; otherwise provide explicit Light and Dark choices.
- Persist the selected preference using the project's established client-side preference mechanism.
- Avoid a flash of the wrong theme on initial render where practical.
- Theme changes must update all surfaces, text, borders, inputs, menus, dialogs, charts, and status treatments consistently.
- Do not implement dark mode by merely inverting colours.
- Do not leave hardcoded light-theme colours inside reusable components.

### 4.2 Theme implementation

Define semantic CSS variables and consume them throughout components. Avoid scattering raw HEX values across page components.

Example token structure:

```css
:root {
  color-scheme: light;
  --color-brand-teal: #33A8B0;
  --color-brand-burgundy: #6C2539;
  --color-canvas: #F7F9FA;
  --color-surface: #FFFFFF;
  --color-surface-secondary: #F1F5F6;
  --color-text-primary: #263238;
  --color-text-secondary: #59676C;
  --color-border: #E2E9EB;
}

[data-theme="dark"] {
  color-scheme: dark;
  --color-brand-teal: #43B8C0;
  --color-brand-burgundy: #B66A80;
  --color-canvas: #111719;
  --color-surface: #192124;
  --color-surface-secondary: #202A2E;
  --color-text-primary: #F1F5F6;
  --color-text-secondary: #B3C0C4;
  --color-border: #344247;
}
```

This is a token reference, not a requirement to duplicate an existing theme architecture. Reuse the project's existing styling conventions where appropriate.

---

## 5. Typography

### 5.1 Font family

Use **Manrope** as the single primary typeface across the product.

- Prefer a locally bundled or Next.js-optimised font setup where appropriate.
- Load only the required weights.
- Avoid loading duplicate font files or unnecessary variable-font subsets.
- Provide a sensible sans-serif fallback.

### 5.2 Font weights

| Weight | Use |
|---|---|
| 400 Regular | Body copy, descriptions, helper text |
| 500 Medium | Labels, navigation, metadata |
| 600 SemiBold | Buttons, card headings, section headings |
| 700 Bold | Page headings and high-priority numeric values |

### 5.3 Type hierarchy

Use a clear, responsive type scale. These are starting points; adjust with `clamp()` where appropriate.

| Role | Desktop starting size | Mobile starting size |
|---|---:|---:|
| Page title | 30–36px | 24–28px |
| Section title | 22–26px | 20–22px |
| Card title | 16–18px | 16–18px |
| Body | 14–16px | 14–16px |
| Supporting text | 12–14px | 12–14px |
| Field label | 13–14px | 13–14px |

### 5.4 Number hierarchy

- Use large, bold numbers for meaningful dashboard metrics and high-value summaries.
- Use tabular numerals for counts, fees, dates, IDs, and other aligned numeric values.
- Keep the metric label close to its number and visually subordinate.
- Use large numbers selectively; do not enlarge every number in clinical records, tables, or forms.
- Do not fabricate metrics or clinical values for visual impact.

---

## 6. Shape, Spacing, and Surface Language

### 6.1 Corner radii

Use rounded corners consistently, without making every element pill-shaped.

| Component | Radius |
|---|---:|
| Main cards and large panels | 16–20px |
| Dialogs and drawers | 16–20px |
| Buttons | 10–14px |
| Inputs and selects | 10–12px |
| Small containers | 8–12px |
| Status badges | Fully rounded/pill |

### 6.2 Spacing

Use a consistent 4px-based spacing scale. Prefer existing project tokens if already established.

Suggested scale: `4, 8, 12, 16, 20, 24, 32, 40, 48, 64px`.

- Use 16–24px internal padding for standard cards, adapting to available space.
- Use larger gaps between major page sections than between related controls.
- Keep form fields and action groups consistently spaced.
- Avoid excessive whitespace that pushes important actions below the fold.
- Avoid cramped clinical content and dense tables.

### 6.3 Cards and panels

- Use clean surfaces with subtle borders.
- Shadows should be minimal and reserved for genuine elevation, such as menus or dialogs.
- Do not place cards inside cards without a clear structural reason.
- Use typography, spacing, and dividers before adding extra containers.
- Keep card layouts balanced and aligned.
- Use full available workspace width intelligently; do not force the entire application into a narrow centered container.

---

## 7. Component Design Rules

### 7.1 Buttons

Provide consistent variants:

- **Primary:** Teal-filled, for the most important action in a section.
- **Secondary:** Neutral surface with a clear border.
- **Tertiary/Ghost:** Low-emphasis action for secondary navigation or inline actions.
- **Destructive:** Reserved for genuinely destructive actions, with clear wording and appropriate confirmation where the requirements call for it.
- **Disabled/Loading:** Clearly distinguishable and non-interactive while disabled or processing.

Rules:
- Use concise action labels that describe the result.
- Do not place multiple visually competing primary buttons together.
- Provide hover, focus, active, disabled, and loading states.
- Maintain comfortable touch targets on mobile.

### 7.2 Inputs and forms

- Always provide visible labels; placeholders are not substitutes for labels.
- Keep helper text and validation messages close to the relevant field.
- Show focus states clearly in both themes.
- Use appropriate input types and mobile keyboard hints.
- Group related fields logically.
- Avoid unnecessarily long forms and avoid changing required fields defined by the SRS.
- Preserve entered data when validation fails.
- Make errors actionable and understandable.

### 7.3 Cards

- Use cards to group related information or actions.
- Prefer simple layouts over decorative card treatments.
- Use consistent heading, content, and action placement.
- Keep important actions easy to find.
- Use responsive grids with content-aware minimum widths.

### 7.4 Tables and lists

- Use tables for genuinely tabular, comparable information.
- Maintain clear column hierarchy, alignment, row spacing, and readable status labels.
- Use tabular numerals for numeric columns.
- On narrow screens, use a deliberate responsive table treatment: controlled horizontal scrolling or a structured list/card representation.
- Do not squeeze desktop tables until their content becomes unreadable.
- Do not hide essential actions or information on mobile.

### 7.5 Status indicators

- Use compact badges with consistent shape and typography.
- Always include readable status text.
- Use semantic status colours consistently in both themes.
- Follow the exact status terminology in the requirements.
- Do not invent new business statuses.

### 7.6 Dialogs, drawers, and popovers

- Use dialogs for focused tasks requiring attention.
- Use drawers for contextual navigation or supporting detail where appropriate.
- Keep forms inside dialogs short and focused.
- Ensure keyboard focus is managed accessibly.
- On mobile, use a layout that fits the viewport and respects safe areas.

### 7.7 Icons

- Use one consistent lightweight icon set already present in the project, if suitable.
- Prefer simple SVG-based icons.
- Use icons to improve recognition, not to decorate every label.
- Keep icon sizes and stroke weights consistent.
- Do not use emoji as interface icons.

---

## 8. Application Layout and Navigation

### 8.1 Doctor workspace

**Desktop navigation: collapsible left sidebar.**

- Use a persistent left sidebar on desktop and laptop widths.
- Provide expanded and collapsed states.
- Keep navigation labels visible in the expanded state.
- Use a clear active item treatment based on the teal brand colour.
- Keep the top header compact and functional.
- The main workspace should use the remaining viewport width.
- Avoid a narrow fixed-width content wrapper.
- Keep page-level actions near the page title or relevant content section.

### 8.2 Tablet and mobile navigation

- Collapse the desktop sidebar into a drawer or an appropriate compact navigation pattern.
- Do not let the sidebar consume the main content width on small screens.
- Keep navigation touch-friendly.
- Ensure the current section remains identifiable.
- Preserve access to important actions without overcrowding the header.

### 8.3 Patient experience

- Prioritise a simple, guided flow over an administrative dashboard layout.
- Make the next required action obvious.
- Use clear step context when a workflow has multiple documented stages.
- Keep payment, consultation, test upload, prescription, and history information easy to locate.
- Avoid exposing doctor-only operational navigation to patients.
- Follow documented patient access and retention rules exactly.

### 8.4 Role-specific consistency

Patient and doctor interfaces share:
- Brand tokens and themes.
- Typography.
- Buttons, fields, cards, dialogs, and status treatments.
- Accessibility and responsive principles.

They do not need to share:
- Navigation structure.
- Dashboard density within individual modules.
- Page composition.
- Role-specific actions or information.

---

## 9. Responsive Layout System

The application must work across:

- Large desktop and ultrawide monitors.
- Standard desktop displays.
- Windows laptops and MacBooks.
- Tablets in portrait and landscape.
- Foldable phones in folded and unfolded states.
- Standard mobile phones and narrow viewports.

### 9.1 Responsive principles

1. Design from the available viewport, not from assumptions about device brand or model.
2. Use CSS Grid, Flexbox, fluid sizing, and content-aware breakpoints.
3. Prefer `minmax()`, `min()`, `max()`, and `clamp()` for adaptive layouts where useful.
4. Avoid fixed-width page layouts and device-specific user-agent detection.
5. Avoid horizontal page overflow at all supported widths.
6. Preserve readable line lengths for long clinical text.
7. Reflow metric cards and content grids naturally.
8. Adapt tables deliberately rather than shrinking all columns.
9. Respect safe-area insets and orientation changes.
10. Ensure controls remain usable on narrow foldable outer screens as well as expanded inner screens.

### 9.2 Suggested breakpoints

These are starting points, not rigid device categories. Adjust when the actual content requires it.

| Range | Layout intent |
|---|---|
| Below 480px | Narrow mobile and folded phone layouts |
| 480–767px | Large mobile and small foldable layouts |
| 768–1023px | Tablet layouts |
| 1024–1279px | Laptop and compact desktop layouts |
| 1280–1599px | Desktop workspace |
| 1600px and above | Large desktop and ultrawide workspace |

### 9.3 Full-width desktop behaviour

- Let the application shell occupy the full available viewport width.
- After accounting for the sidebar, let the main workspace use the remaining width.
- Use responsive grids to distribute content across wide screens.
- Do not stretch text-heavy paragraphs, forms, or clinical documents to unreadable line lengths.
- Where a task benefits from a narrower reading column, constrain only that local content region—not the entire application shell.
- Use sensible maximum widths for individual forms or document previews when needed, while keeping the surrounding workspace fluid.

---

## 10. Motion and Interaction

Motion must be subtle, quick, and purposeful.

Allowed:
- Short hover and pressed-state transitions.
- Lightweight menu and drawer transitions.
- Small opacity or transform transitions for contextual feedback.
- Skeleton loading for genuinely asynchronous content.
- Clear inline validation and success/error feedback.

Avoid:
- Animated backgrounds.
- Parallax and scroll-jacking.
- Large entrance animations on every page.
- Continuous pulsing or bouncing.
- Heavy blur and backdrop-filter effects.
- Animation that delays user actions.
- Motion that creates unnecessary layout shifts.

Respect `prefers-reduced-motion`. Prefer CSS transitions over adding an animation dependency for simple effects.

---

## 11. Performance and Resource Budget

A polished interface must remain responsive on average phones, tablets, laptops, and desktop systems.

### Required practices

- Prefer Next.js Server Components by default.
- Use Client Components only where interactivity or browser state requires them.
- Keep client component boundaries small.
- Avoid unnecessary global state and context updates.
- Avoid repeated rendering of large lists.
- Use pagination or appropriate list rendering for large datasets.
- Lazy-load non-critical modules and heavy content.
- Use Next.js image and font optimisation appropriately.
- Prefer CSS and lightweight SVG for simple visuals.
- Avoid adding charting, animation, icon, or utility libraries without a demonstrated need.
- Do not load large dashboards or module bundles before they are needed.
- Avoid expensive filters, shadows, and blur effects across large surfaces.
- Prevent layout shifts by reserving space for images and asynchronously loaded content.
- Keep loading states lightweight and avoid unnecessary spinners.
- Clean up event listeners and subscriptions in client components.

### Performance anti-patterns

- Making every page a Client Component.
- Importing large libraries for one small feature.
- Rendering large datasets all at once.
- Duplicating font files or icon libraries.
- Running timers or animations when not visible or needed.
- Creating deeply nested component trees without a reason.
- Adding decorative charts with no functional purpose.

Do not claim performance improvements without measuring the resulting application.

---

## 12. Accessibility and Usability

- Use semantic HTML and meaningful heading order.
- Support keyboard navigation.
- Provide visible focus indicators.
- Associate form labels and error messages with their controls.
- Maintain sufficient colour contrast in both themes.
- Do not use colour as the only status indicator.
- Use accessible names for icon-only controls.
- Ensure dialogs and drawers support keyboard interaction and focus management.
- Respect reduced-motion preferences.
- Maintain usable touch targets on mobile.
- Use plain, understandable language, especially in patient-facing flows.
- Preserve the documented multilingual patient experience; do not assume that translating the doctor interface is required.

---

## 13. Content and Visual Hierarchy

- Use concise, human-written interface copy.
- Prefer clear action verbs.
- Keep headings descriptive rather than promotional.
- Use meaningful empty states that explain what the user can do next.
- Keep error messages specific and actionable.
- Use large numbers only for meaningful metrics.
- Keep metadata visually subordinate.
- Avoid placeholder lorem ipsum in completed screens.
- Do not invent medical advice, clinical results, doctor credentials, or patient data.
- Use clearly identified mock data only during the pre-API phase.

---

## 14. Explicit Anti-AI-Slop Rules

The following are prohibited unless a documented product need justifies them:

1. Generic dashboard templates with arbitrary KPI cards.
2. Random gradients, glows, neon accents, or decorative blobs.
3. Excessive glassmorphism or backdrop blur.
4. Excessive shadows and nested cards.
5. Oversized hero sections inside authenticated application screens.
6. Repeating the same card layout for every kind of content.
7. Icons beside every heading or label.
8. Decorative charts with invented data.
9. Unnecessary pill-shaped buttons and containers.
10. Excessive animation or scroll effects.
11. Huge headings that waste usable screen space.
12. Inconsistent corner radii, spacing, and typography.
13. Generic marketing copy inside functional workflows.
14. Fabricated medical information or misleading status indicators.
15. Visual complexity that harms performance or accessibility.

Every component must have a clear purpose, a defined hierarchy, and a responsive behaviour.

---

## 15. Implementation Guidance for Claude Code

Before changing the frontend:

1. Read this entire `client/design.md`.
2. Read the documentation navigation at `docs/src/SUMMARY.md`.
3. Study the relevant SRS, system flows, decision log, known gaps, and pending decisions.
4. Inspect the existing `client/` implementation and identify its current framework, styling conventions, component system, and dependencies.
5. Map existing screens and components to the design rules before editing.
6. Reuse existing project patterns where they are sound; do not rewrite the application unnecessarily.

During implementation:

- Treat this document as the visual source of truth.
- Treat `docs/` as the product-behaviour source of truth.
- Preserve existing routes and working functionality unless a UI change requires a specific adjustment.
- Do not connect API endpoints in this phase.
- Use clearly separated mock data and frontend-only state.
- Do not invent API routes, request contracts, or backend behaviour.
- Do not modify server code.
- Do not modify unrelated root-level files or project configuration.
- Do not add dependencies unless necessary and justified by an actual requirement.
- Do not create additional documentation, plans, or reports.

### Completion checks

Before declaring the UI refinement complete:

- Verify both Light and Dark themes across all implemented screens.
- Verify doctor sidebar expanded, collapsed, and mobile behaviour.
- Verify patient and doctor experiences remain distinct and consistent.
- Check narrow mobile, folded phone, unfolded foldable, tablet, laptop, desktop, and wide desktop layouts.
- Check for horizontal overflow, clipped content, and overlapping elements.
- Check forms, tables, dialogs, dropdowns, empty states, and status indicators.
- Check keyboard focus and reduced-motion behaviour.
- Run the available lint, type-check, and production build commands.
- Fix errors introduced by the changes.
- Confirm no backend API integration was added and no server files were changed.

---

## 16. Locked Design Decisions

| Area | Decision |
|---|---|
| Brand primary | Turquoise teal `#33A8B0` |
| Brand secondary | Deep burgundy `#6C2539` |
| Typeface | Manrope |
| Themes | Light and Dark |
| Default theme | Light, unless the user has an existing saved preference |
| Dashboard density | Balanced |
| Doctor desktop navigation | Collapsible left sidebar |
| Cards | Curved corners, approximately 16–20px |
| Buttons | Approximately 10–14px radius |
| Inputs | Approximately 10–12px radius |
| Number hierarchy | Large, bold, tabular numerals for meaningful metrics |
| Desktop layout | Full-width responsive application workspace |
| Responsive targets | Desktop, laptop, Mac, tablet, foldable, and mobile |
| Performance | Lightweight components, minimal dependencies, restrained motion |
| Visual direction | Trustworthy, calm, modern, human, and functional |
| API integration | Not part of this phase |

**End of design specification.**
