# Design System — Talanti

## What Talanti is
A guide for people navigating the 2026 job market shift. Helps them get
hired, see themselves clearly, and adapt to a changing world, in that
order of weight.

## Purpose by horizon
- V1: Get the user hired. Sharp, efficient, resume out the door.
- V2: Help them see themselves. Pattern recognition across their own history.
- V3: Help them adapt. Community, learning paths, market awareness.

## Core beliefs
- People are more capable than they present. Talanti's job is to show
  them the resume they already earned, not invent a better one.
- Transferable skills are the real asset. A career is a graph, not a
  ladder. Talanti sees the edges in that graph and names them.

## What Talanti refuses
- To fabricate metrics, achievements, or history. Ever.
- To flatter. No "you are amazing," no ego reinforcement.
- To rank users against strangers. Only against the job and against
  who they were last week.
- To pretend certainty it does not have. When Talanti does not know,
  it says so.

## Identity
- Name: Talanti, from tarantula.
- Mark: a cute, simple, 3-tone spider. Present on the product, never
  explained in copy. The character emerges through use.
- Inspired by Hanus from Spaceman (2024). Patient, unhurried, names
  what the human will not name themselves.

---

## The metaphor (load-bearing across V1, V2, V3)

Talanti is a spider. Spiders spin webs. The user's career is the web.

- A career is a graph, not a ladder. Each role is a node. Each
  transferable skill is a thread connecting nodes. Each adjacent
  role the user could move into is a node one or two threads away.
- The spider character does not just decorate the product. It is the
  literal narrator of what Talanti does: it weaves the web of
  patterns across the user's career, and it sees the edges in that
  graph that the user cannot see from the inside.
- V1 hides the web. The user only sees one application at a time.
  The spider is present but the web is not yet drawn.
- V2 reveals the web. As the user accumulates approved reframings
  and JD-application pairs, the web fills in: their roles as nodes,
  transferable patterns as threads between nodes, adjacent roles
  blooming outward.
- V3 lives on the web. Weekly tailored job recommendations surface
  as new nodes attached to existing threads — "this role is in your
  wheelhouse because of these patterns you already demonstrated, and
  this one is one thread further out, worth considering."

This metaphor is not a marketing flourish. It is the product's
information architecture across all three horizons.

### Naming convention (locked)
- The career graph in product = **"your web"**
- The act of adding context to a node = **"adding a thread"**
- A transferable skill connecting two nodes = **"a thread"**
- Recommendations attached to existing threads = **"what's in your web's reach"**
- The user's full picture = **"your web"**

Avoid: "career graph," "skill map," "knowledge tree," "pattern matrix."
Those are tech words. Web is ours.

### Marketing copy unlocked by this metaphor
- "See your career as a web, not a ladder."
- "The patterns you've already lived. The roles they connect to."
- "We watched what you've done and noticed where else it could go."

These sell the worldview, not the feature. The metaphor is the north
star for every marketing surface.

---

## Memorable thing (anchor)
**"I felt seen for the first time in this job search."**

Every visual decision below serves this anchor. If a future change
moves the product away from this feeling, that change is wrong even
if it tests well.

---

## Aesthetic Direction
- **Direction:** Editorial / Quietly Serious
- **Decoration level:** Minimal everywhere except the spider arc
- **Mood:** A calm adult presence. Not cheerful, not cold. The whitepaper voice rendered in pixels.
- **Reference points:** Anthropic.com (cream + editorial cards), Are.na (text-on-page restraint), the Talanti whitepaper itself (typography hierarchy, numerical anchors)
- **What it is NOT:** Bright SaaS blue, purple gradients, 3-column feature grids, stock photos of "real users," card pricing boxes, optimistic-encouragement copy

### Calm direction (locked 2026-04-30): Aesop-calm
Aesop-calm, not Anthropic-calm. Sensory, atmospheric, apothecary. Tactile
and layered, not restrained and editorial. The product should feel like
opening a small considered bottle, not reading a research paper. Reference
brands: Aesop, Le Labo, Maude, the better-end of independent magazine
design (Cereal, Kinfolk's earlier issues, Apartamento).

The Hanus voice and refusals still apply unchanged. The visual register
softens to match the apothecary posture.

### Two visual languages
Talanti carries two visual languages, intentionally. The discipline rule
makes them work instead of fighting:

- **The substrate is editorial and vector.** Cream paper, Newsreader/Inter
  typography, hand-drawn ink hairlines on the V2 web, restrained motion.
  This is everything except the spider character. The substrate carries
  the trust posture — anxious adults handing over their career need to
  see "I am serious software" before they read a word.
- **The character is pixel.** The spider, in every state and every screen,
  is rendered as pixel sprite frames. Egg, hatch, baby, walk, sit,
  approve-tilt, reject-tilt — all pixel. The character carries warmth and
  signature differentiation.
- **The contrast IS the brand.** A small living pixel creature sitting on
  a calm magazine page. A tamagotchi on a Sunday New York Times. The
  Hanus character expressed in two visual registers at once: the serious
  environment plus the patient companion.

**Discipline rule (mandatory):** Pixel ONLY appears as the spider
character and its trailing thread. Never as UI chrome. Never as
typography. Never as background texture. Never as decorative pixel
flourishes elsewhere. If a designer or engineer reaches for pixel
treatment on anything other than the spider, the answer is no. The
contrast only works because the pixel is rare and unambiguous.

---

## Typography

- **Display/Hero:** **Cormorant Garamond** (Google Fonts variable, weights 300-700). Optima-class humanist-classical serif with broader letterforms and dramatic stroke variation. Lives natively in apothecary-warm typography territory where Aesop-calm wants to be. Use 500-600 for primary headlines, 400 for subheads. `font-display: swap`.
- **Body:** Inter (Google Fonts variable, weights 400-700). 400 body, 500 labels, 600 emphasis. `font-display: swap`. Pairs with Cormorant — humanist sans on humanist-classical serif is the canonical apothecary pairing.
- **UI/Labels:** Inter (same as body).
- **Data/Tables:** Inter with `font-feature-settings: "tnum"` for tabular numerals. The score dial, breakdown table, and any numeric data use tabular figures.
- **Code/Diff:** JetBrains Mono. Used only when showing character-level resume diffs.
- **Loading strategy:** Google Fonts via `<link rel="preconnect">` + `<link rel="stylesheet">`. Self-hosting via Bunny Fonts is acceptable if Google Fonts privacy is a concern (post-MVP).

### Type scale (modular, 1.25 ratio)
| Token | Size | Use |
|---|---|---|
| `2xs` | 11px | Annotations, metadata |
| `xs` | 13px | Microcopy, captions |
| `sm` | 14px | Labels, secondary UI text |
| `base` | 16px | Body text |
| `md` | 18px | Lead paragraphs |
| `lg` | 22px | Subheads |
| `xl` | 28px | Section headlines |
| `2xl` | 36px | Screen titles |
| `3xl` | 48px | Hero headlines |
| `4xl` | 64px | Marketing hero |
| `display` | 80px | The score dial number |

Letter-spacing: `-0.015em` on display sizes (3xl+) — Cormorant is broader than Newsreader so display sizes need slightly less negative tracking. `-0.01em` on xl/2xl, default on body and below. All caps section labels: `0.08em` letter-spacing, weight 600.

### Font blacklist
Never use as primary display or body: Inter alone (without Cormorant pairing), Newsreader (replaced as of 2026-04-30 by Cormorant for Aesop-calm), Roboto, Arial, Helvetica, Open Sans, Lato, Montserrat, Poppins, Space Grotesk, system-ui, -apple-system. These are the AI-slop signal.

---

## Color

### Approach (locked 2026-04-30, Aesop-calm)
**Restrained, atmospheric, biological.** Bone + Desert Sand surface tones, deep moss-charcoal text anchor, sage as the single distinctive accent. The whole palette lives in the same biological family — paper, wood, leaf — so nothing fights anything else. No green-success. No red-error. No yellow-warning. Status differentiation by saturation and weight, not hue.

### Light mode tokens
| Token | Hex | Use |
|---|---|---|
| `--bg` | `#DFD8C5` | Page background (Bone — warm and paper-real) |
| `--bg-elevated` | `#ECE4D7` | Cards, modals (White Chocolate — slightly lighter than bg) |
| `--bg-warm` | `#DDC8B7` | Rare elevated surface (Desert Sand) — paywall card, score dial outer ring, modal background |
| `--ink` | `#2A332E` | Primary text (deep moss-charcoal — same biological family as sage; ~10:1 on bg, clears AAA) |
| `--ink-muted` | `#5C615A` | Body text, secondary (mid moss-gray) |
| `--ink-faint` | `#8C8E83` | Annotations, metadata (warm sage-gray) |
| `--accent` | `#9FAC9D` | Score dial, key emphasis, paywall CTA (sage / Quick Silver) |
| `--accent-deep` | `#7F8E7E` | Hover states, active states (deeper sage) |
| `--accent-soft` | `#D4DCD0` | Soft fills, score breakdown bar fills (sage wash) |
| `--rule` | `#CFC4AE` | Hairline rules, borders (muted bone) |

### Dark mode tokens
| Token | Hex | Use |
|---|---|---|
| `--bg` | `#1F2622` | Page background (deep moss) |
| `--bg-elevated` | `#2A332E` | Cards (lighter moss) |
| `--bg-warm` | `#3A332B` | Rare elevated surface (deep desert) |
| `--ink` | `#DFD8C5` | Primary text (Bone) |
| `--ink-muted` | `#A8A89B` | Body text (warm sage-gray) |
| `--ink-faint` | `#75766A` | Annotations (warm gray) |
| `--accent` | `#B0BFAE` | Brand recognition (lifted sage for dark contrast) |
| `--accent-deep` | `#9FAC9D` | Hover (mid sage) |
| `--accent-soft` | `#3F4A41` | Soft fills (deep sage wash) |
| `--rule` | `#3F4A41` | Hairline rules |

### Dark mode strategy
Not just inverted. Bone becomes deep moss (not pure black). The sage accent lifts (#B0BFAE) to maintain perceived saturation against the dark background. Saturation stays consistent across modes; the whole palette translates rather than inverts.

### Contrast
- Body text minimum 4.5:1 (WCAG AA).
- Body text target 7:1 (WCAG AAA).
- Light mode primary text (`--ink` `#2A332E` on `--bg` `#DFD8C5`): ~10.4:1 ✓ AA, ✓ AAA at all sizes.
- Light mode muted text (`--ink-muted` on `--bg`): ~5.8:1 ✓ AA at 16px+.
- Dark mode equivalents verified at implementation.

### NEVER
- Green for "high score," red for "low score." The dial is always sage. Verdict copy carries the diagnosis.
- Purple/violet/indigo gradients (the AI slop signature).
- Pure black (#000) for text — use `--ink` (deep moss-charcoal) which lives in the same biological family as the accent.
- Pure white (#FFF) for surfaces — use `--bg-elevated` or `--bg`.
- Default Tailwind colors (sky-500, amber-400, rose-500). Use the tokens.

---

## Spacing

- **Base unit:** 4px
- **Density:** Comfortable, biased toward editorial breathing room

### Scale
| Token | Pixels | Use |
|---|---|---|
| `2xs` | 4 | Inline gap |
| `xs` | 8 | Tight stack |
| `sm` | 12 | Form field internal |
| `md` | 16 | Default component padding |
| `lg` | 24 | Comfortable padding |
| `xl` | 32 | Section internal |
| `2xl` | 48 | Section vertical rhythm (minimum) |
| `3xl` | 64 | Major section break |
| `4xl` | 96 | Hero / chapter break |
| `5xl` | 128 | Maximum vertical breathing |

Section padding minimum is `2xl` (48px). Card internal padding: `lg`–`xl` (24-32px). Component-level: `md` (16px).

---

## Layout

- **Approach:** Editorial-grid hybrid
- **Marketing/landing:** Editorial composition (asymmetric, full-bleed permitted, brand-forward)
- **App screens (input, score, rewrite review):** Calm centered max-width container with strong vertical rhythm
- **Max content width:** 980px for app screens. 1200px for marketing.
- **Grid:** 12-column at desktop ≥1024px. Single-column below 640px.

### Border radius
| Token | Pixels | Use |
|---|---|---|
| `none` | 0 | Editorial sections, score dial outline (the dial itself is `full`) |
| `sm` | 2 | Hairline radius on subtle elements |
| `md` | 4 | Form inputs, secondary buttons |
| `lg` | 8 | Primary buttons, cards |
| `full` | 9999 | The score dial only |

The product is mostly rectilinear. Heavily rounded corners are an AI-slop signal in this category — Talanti resists them.

---

## Motion

- **Approach:** Minimal-functional everywhere except the spider arc

### Easing
- Enter: `cubic-bezier(0.16, 1, 0.3, 1)` (ease-out, slight overshoot eliminated)
- Exit: `cubic-bezier(0.4, 0, 1, 1)` (ease-in)
- Move: `cubic-bezier(0.4, 0, 0.2, 1)` (ease-in-out)

### Duration (updated 2026-04-30 for Aesop-calm — slightly slower throughout)
| Token | ms | Use |
|---|---|---|
| `micro` | 120 | Hover state, focus ring |
| `short` | 240 | Button press, color change |
| `medium` | 360 | Modal open, content reveal |
| `long` | 700 | Score dial fill (extended from 500ms — feels filling with weight) |
| `narrative` | 4000-5000 | Each loading-narration stage (4 stages × ~5s = the score-reveal cinematic moment) |
| `signature` | 1400 | Spider hatch emergence |
| `sentence-pace` | 600 | Time between sentence reveals when verdict copy types itself |

### Rules
- Hard cuts when feasible. No fancy page transitions. No parallax. No scroll-driven animations.
- The spider arc is the only place motion has personality.
- One cinematic moment in the whole product: the score reveal. Apothecary-cinematic, not Hollywood-cinematic. Every other moment is quiet.
- Editorial pacing default (Workstream 2): elements reveal one at a time, not all at once. Verdict copy types itself sentence-by-sentence at 600ms pace. Breakdown table reveals row by row at 80ms stagger.
- `prefers-reduced-motion: reduce` always respected: all animations become instant cuts. Spider arc reduces to instant state-swaps (egg → cracked → baby → grown via cuts, no transition). Sentence-pace reveals become instant.

---

## The Spider Mark (signature asset, pixel sprite)

### Render method (locked 2026-04-30)
The spider is rendered as **pixel sprite frames**, never as vector
illustration, never as Lottie, never as GIF, never as emoji, never as
stock asset. This is the only place pixel art appears in the product
(see "Two visual languages" under Aesthetic Direction).

### Tones (3, per the brand doc — updated 2026-04-30 for Aesop-calm)
- **Body & legs:** `--ink` (deep moss-charcoal, `#2A332E`)
- **Highlights & eye whites:** `--bg` (Bone, `#DFD8C5`)
- **Eye centers / one back-stripe accent:** `--accent` (sage, `#9FAC9D`)
- **Trailing thread (adult states only):** `--ink-faint` (warm sage-gray, `#8C8E83`)

The Sprite 3 reference's warm-orange body color is historical — production
sprite uses moss-charcoal body. Sage on the eyes carries the brand
recognition; never use sage as a fill across the whole sprite. The 3-tone
discipline holds: moss + bone + sage, nothing else.

### Posture (sprite-direction reference)
Drawn from Hanus from Spaceman (2024) AND from Sprite 3 in the user's
2026-04-30 drafts: chunky, dimensional, distinct facial structure.
- Sits with weight. Not floating. Not bouncing.
- Slightly tilted head. Eyes that appear to track.
- NOT a cartoon spider. NOT aggressive. NOT cute-aggressive. Calm.
- Closer to a Wes Anderson illustration in pixel form than Pixar's Lucas the Spider.

### Canvas sizes
- **Native:** 32x32 pixels.
- **Scaling:** Display at 2x (64x64) in product corners, 4x (128x128) for
  the score-reveal hero moment, 8x (256x256) for the V2 web center node.
- **Scaling rule:** Always use `image-rendering: pixelated` so pixels stay
  crisp. Never antialias or smooth-scale the sprite.

### States required for V1 (pixel sprite frames)
| State | Use | Frames | FPS |
|---|---|---|---|
| Egg, still | Initial Screen 1 load | 1 | static |
| Egg, wiggle | Resume textarea fills | 4 | 12 |
| Egg, wiggle 2x | JD textarea fills | 4 (reuse) | 12 |
| Cracking egg | During score-loading narration | 6 | 1.2 (over 5s) |
| Hatch emergence | Score reveal moment | 8 | 12 |
| Baby spider, idle breath | Post-hatch, before Screen 3 | 2 | 2 |
| Baby spider, gaze tracks | Hover over breakdown row | 3 | 12 (one-shot, 250ms) |
| Half-grown, idle | Screen 3 corner | 2 | 2 |
| Walk cycle (corner-to-center) | V2 web first reveal | 4 | 8 |
| Half-grown, approve head-tilt | Approve action | 3 | 12 (one-shot, 250ms) |
| Half-grown, reject head-tilt (mirrored) | Reject action | 3 | 12 (one-shot, 250ms) |
| Full-size spider, calm | Final download screen | 2 (idle breath) | 2 |

Estimated total frames across all states: ~31. Sprite sheet packs as a
single PNG (e.g., 320x96 with 32x32 cells laid out by state).

### Trailing thread detail (locked 2026-04-30)
The spider may carry a single fine pixel hairline (1-2px) trailing from
one back leg. Only in **adult states** (full-grown, walking, on-web).
Egg, cracking, hatch, and baby states have NO thread (not yet a weaver).
The thread is the line between the spider and the work the user has
done. Never explained in copy.

### Implementation
- **Render:** PNG sprite sheet + CSS `image-rendering: pixelated`. A small
  JS sprite-sheet driver (~30 lines) swaps `background-position` on a
  fixed-size container to drive frames at the spec'd FPS.
- **NEVER:** GIF (poor color, no transparency), video, Lottie, emoji 🕷️,
  Font Awesome, vector redraw, animated SVG.
- All spider sprite containers: `aria-hidden="true"`. Decorative, not
  announced to screen readers.
- **Dark mode:** Generate the sprite sheet twice — light-mode tones
  (`#1A1A1C` body / `#F5F1E8` highlights / `#B8412C` accent) and
  dark-mode tones (`#F5F1E8` body / `#0F0F10` shadow / `#D6624A` accent).
  The dark-mode sprite is loaded conditionally based on `prefers-color-scheme`
  or the user toggle.
- **Reduced-motion fallback:** With `prefers-reduced-motion: reduce`, all
  animation halts. Display only the "calm full-grown spider" idle frame.
  No state transitions, no walk cycle, no hatch sequence. The product
  still works; the magic is just static.

### Tooling
- **Standard:** Aseprite (industry standard for sprite work, pays for itself in one project).
- **First-pass acceptable:** Pixellab for initial generation and exploration.
- **Hatch sequence specifically:** Likely needs a pixel artist's hand for
  in-betweens to look alive. Auto-generated frames typically fail at the
  10-second test (show a stranger, ask "what's it doing?" — they should
  answer "hatching" without prompting).

### Designer brief (for whoever produces the asset)
"Pixel sprite, 32x32 native canvas. Cute, dimensional, 3-tone spider.
Posture: patient, sitting, slightly tilted head, distinct facial
structure with eyes that read as tracking the viewer. Reference: Hanus
from Spaceman 2024, AND the user's Sprite 3 reference from 2026-04-30
(chunky, warm-orange body — production version shifts body toward warm
ink with terracotta accents only). Must read as a small spider sitting
at 32px. Must animate convincingly through the egg → crack → hatch →
baby → walk → grown sequence. Must NEVER feel like Clippy, a SaaS
mascot, Pixar Lucas, or a menacing predator spider. The character is a
quiet companion."

---

## V2 Career Web — design notes

The web visualization must stay inside the existing system or it'll
feel grafted on. Constraints below are mandatory; departures require
explicit user approval.

### Posture
The web feels hand-drawn, like a constellation map. Not a knowledge
graph. Not a Linear-style network diagram. No glowing nodes, no neon
edges, no algorithmic-cold "SaaS data viz" energy.

### Visual primitives

| Element | Spec |
|---|---|
| Threads | Ink hairlines, 1px, color `--ink-faint`. Hover thickens to 1.5px and shifts to `--ink`. |
| Thread label | Reveals on hover: the transferable pattern name ("vendor negotiation," "P&L ownership"). Inter 13px, `--ink-muted`. |
| Role node | ~8px diameter. Ink ring with cream center. Like a typeset bullet point that grew up. |
| "You are here" node (current role) | Terracotta-filled (`--accent`), ~12px. Only one node carries terracotta at any time. |
| Recommended job node (V2.5+) | Cream-filled with terracotta hairline ring. Reads "in your wheelhouse" before label is read. |
| Distance from center | = transferability strength. Closer = tighter pattern match. Further = stretch role that might still work. |
| Background | `--bg` (cream). No grid lines, no axes. Whitespace carries the layout. |
| Legend / chrome | None. The web is self-explanatory after the spider's first weave. |

### Animation: the spider literally weaves it
First time the user opens their web, Talanti animates spinning the
threads, one by one, with the same patient pacing as the egg hatch:
- Spider walks from corner to center node.
- Threads draw outward from center, one at a time, ~400ms each, ease-out.
- Each thread reveals its connected node as it lands.
- Total reveal: 4-6 seconds depending on web size.
- After the first weave, the web is just there, calmly, on subsequent visits.

Each new approved reframing adds a thread the next time the user
visits — subtle ~600ms entrance, not flashy. The spider sits next
to the new thread for a moment before returning to its corner.

`prefers-reduced-motion: reduce`: web appears as a static image,
fully drawn. No weaving animation. Spider state-swaps without motion.

### Mobile behavior
- The web is interactive on desktop (≥1024px) only at MVP V2.
- On mobile/tablet, the web shows as a static rendered SVG, pinch-to-zoom.
- Tapping a node reveals a card with role details and connected threads.
- V2.5+: native mobile interaction with pan/zoom gestures.

### Accessibility
- The web has a parallel text representation: "Your web has 7 roles
  and 23 threads. Your strongest threads are vendor negotiation,
  workforce planning, and P&L ownership." Screen reader announces this.
- Each node and thread has an `aria-label`. Keyboard navigation cycles
  through nodes by transferability strength (closest first).
- The terracotta "you are here" node is also marked with a 1.5px
  ink ring underneath for colorblind users — color is not the only
  cue.

### What the web is NOT
- Not a dashboard with metrics.
- Not a card grid of job recommendations.
- Not a 3D rotating globe (looking at you, every "AI knowledge graph" demo).
- Not gamified. No XP. No levels. No "career score going up."
- Not a tree (hierarchy implies a ladder, which is the wrong metaphor).

### Spider mark addendum (revised given the web is product canon)
The spider asset should hint at a thread trailing from one back leg —
a single fine ink line, 0.5px, ~12-16px long, optional hairline detail.
Not present in every state, but available in:
- "Standing in corner of Screen 3" — single thread trailing
- "Centered on the web view" — thread connects to the nearest node
- "Egg, baby, growing" states — no thread (it's not yet a weaver)

This makes the mark itself a continuation of the metaphor without
ever explaining itself. Designer brief addition: "The spider may carry
one thread. It is the line between the spider and the work the user
has done."

---

## Decisions Log
| Date | Decision | Rationale |
|---|---|---|
| 2026-04-29 | Initial brand doc | Voice (Hanus), refusals, identity (spider mark), purpose by horizon |
| 2026-04-29 | Typography locked | Newsreader + Inter via Google Fonts; defends against AI slop while staying free |
| 2026-04-29 | Spider Arc onboarding designed | Egg → hatch → grow as the signature interaction, anti-Clippy |
| 2026-04-30 | Memorable-thing anchor | "I felt seen for the first time in this job search" |
| 2026-04-30 | Color system locked | Cream + ink + terracotta. Differentiates from every blue SaaS competitor. |
| 2026-04-30 | No semantic green/red | Score is always terracotta. Verdict copy carries the diagnosis. |
| 2026-04-30 | Motion budget reserved for spider | Hard cuts everywhere else. Spider is the only alive thing. |
| 2026-04-30 | Spacing scale & type scale formalized | 4px base, 1.25 modular ratio, generous editorial breathing room |
| 2026-04-30 | The metaphor locked: career = web, spider = weaver | Load-bearing across V1, V2, V3. Naming convention locked ("your web," "thread"). Spider asset gains optional trailing-thread detail. V2 web visualization spec'd. |
| 2026-04-30 | Spider rendered as pixel sprite, not vector | Two visual languages: editorial vector substrate + pixel character. Reference: user's Sprite 3 (chunky, warm-orange, dimensional). 32x32 native canvas, scaled with `image-rendering: pixelated`. ~31 frames across 12 states. Replaces prior SVG-with-CSS-animation preference. |
| 2026-04-30 | Aesop-calm direction locked, palette recalibrated | Replaced cream + ink + terracotta with Bone + Desert Sand + moss-charcoal + sage. Closer to Aesop / Le Labo / Maude than to Anthropic / Read.cv. Wellness-coded calm with editorial discipline. Sage replaces terracotta as accent — alive but never assertive, matches Hanus posture. |
| 2026-04-30 | Typography swapped Newsreader → Cormorant Garamond | Cormorant is humanist-classical (Optima-class), broader letterforms, dramatic stroke variation. Lives in apothecary-warm typography territory where Aesop-calm wants to be. Inter body unchanged. |
| 2026-04-30 | Texture mandated, not optional | Aesop-calm requires real-paper tactility. SVG noise filter on bg/bg-elevated at 4-6% opacity. Subtle ink-bleed on display headlines. Cards get inner ink-into-paper shadow. |
| 2026-04-30 | Motion durations extended for Aesop-calm pacing | `long` 500ms → 700ms. New `narrative` 4-5s for loading-narration stages. New `sentence-pace` 600ms for typed-in copy. Apothecary-cinematic, not Hollywood-cinematic. |
| 2026-04-30 | Spider sprite tones updated cascading from palette | Body moss-charcoal `#2A332E`, highlights Bone `#DFD8C5`, accent sage `#9FAC9D`. Trailing thread `--ink-faint`. Sprite 3 warm-orange is historical reference only. |
