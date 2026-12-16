# Design & UI Guidelines

Build interfaces with a visual language inspired by ShaorMap.ro. Prioritize a distinctive identity, strong visual hierarchy, clean layouts, and consistent reusable components.

## 1. Visual Identity

- Use a bold, recognizable visual identity rather than a generic SaaS template.
- Combine warm, energetic accent colors with neutral backgrounds.
- Use brand colors purposefully, not indiscriminately.
- Maintain strong contrast between text, backgrounds, and interactive elements.
- Avoid excessive gradients, decorative effects, and unnecessary visual noise.

## 2. Colors

Reference brand palette:

- Primary gold: `#FFC629`
- Accent red: `#D23000`

Use these as brand references. Adapt neutral colors to the project:

- Background: warm off-white or light neutral.
- Surface: white or subtle neutral.
- Primary text: near-black.
- Secondary text: muted gray.
- Borders: subtle, low-contrast gray.

Use gold for prominent highlights, selected states, and important UI elements. Use red sparingly for emphasis and meaningful actions.

Never sacrifice text readability for brand consistency.

## 3. Typography

- Use a clean, modern sans-serif typeface.
- Establish a clear hierarchy between page titles, section headings, body text, and metadata.
- Use bold typography for important headings and key information.
- Keep body text comfortably readable.
- Use consistent font weights and sizes.
- Avoid excessive uppercase text and unnecessary decorative typography.

## 4. Layout & Spacing

- Prefer structured, content-rich layouts over oversized empty sections.
- Establish a clear visual hierarchy within every page.
- Align content consistently.
- Use a centered content container with sensible maximum widths.
- Maintain consistent spacing between sections and components.
- Use whitespace to separate content, not as decoration.
- Prefer grids and structured columns when displaying collections of content.
- Keep layouts balanced at every screen size.

## 5. Components

Use consistent, reusable visual patterns for:

- Cards: clean surfaces, subtle borders, restrained shadows, consistent padding.
- Buttons: clearly distinguish primary, secondary, and destructive actions.
- Inputs: simple backgrounds, visible borders, clear focus states.
- Navigation: compact, recognizable, easy to scan.
- Badges: small, contextual labels with restrained colors.
- Icons: consistent style, size, and stroke weight.
- Images: intentional aspect ratios, consistent cropping, and appropriate object positioning.

Components should feel like parts of one cohesive interface, not independent design experiments.

## 6. Interactions

Every interactive element must have clear visual feedback.

- Hover: subtle background, border, or color change.
- Active: visually distinguish the currently selected element.
- Focus: visible keyboard-accessible focus indicator.
- Disabled: clearly communicate unavailable actions.
- Loading: provide appropriate loading feedback.
- Transitions: subtle and fast; avoid excessive animation.

## 7. Responsive Design

- Design mobile and desktop layouts deliberately.
- Adapt grids, navigation, spacing, and typography to available screen width.
- Prevent horizontal overflow.
- Maintain usable touch targets.
- Preserve visual hierarchy on smaller screens.
- Never simply shrink the desktop layout to fit mobile.

## 7a. Editing document content in place

When an editor operates on content that is itself text (the existing text of a
PDF page), the interface is the content: the user must see, and type over, the
document's own text, in its own typeface, type size and colour, at its own
position. No element of the app's chrome may appear over or around that text:
no backdrop, border, outline, shadow, padding, highlight, toolbar, popover or
dialog. The only extra thing on screen is the text caret, and the caret keeps
the text's own colour. Focus feedback on such an element is deliberately
omitted: a focus ring would be chrome around the user's text.

This rule overrides the focus/hover feedback rules above for the in-place text
editor only. Progress and errors are reported outside the edited text (status
bar, save menu, a line below the text).

## 8. Strict Design Rules

- Consistency is more important than introducing new visual ideas on every page.
- Reuse existing components and visual patterns.
- Do not invent new colors, typography styles, radii, shadows, or spacing values without a reason.
- Avoid generic dashboard aesthetics.
- Avoid excessive rounded corners, pill-shaped containers, and nested cards.
- Avoid unnecessary borders, shadows, gradients, and animations.
- Do not use emojis as substitutes for proper icons.
- Do not add decorative elements that compete with actual content.
- Prioritize clarity, usability, and visual coherence over novelty.

**Final requirement:** Every new page and component must look like it belongs to the same product. When uncertain, prefer the simpler, more consistent design.
