# CLAUDE.md — Talanti

## Design System
Always read `DESIGN.md` before making any visual or UI decisions.
All font choices, colors, spacing, aesthetic direction, motion specs, and the
spider mark behavior are defined there.

Do not deviate without explicit user approval. In QA mode, flag any code that
doesn't match DESIGN.md tokens.

Specific things that will get flagged in review:
- Any color value that is not a `--*` token from DESIGN.md
- Any font that is not Cormorant Garamond, Inter, or JetBrains Mono (note: Newsreader was locked then unlocked 2026-04-30 — do not reintroduce)
- Any green/red/yellow used as semantic status (status is saturation + weight, not hue)
- Any animation that has personality outside the spider arc
- Any heavy border-radius that drifts toward "bubbly SaaS" defaults
- Any emoji 🕷️ or stock spider asset standing in for the spider mark
- The spider rendered as anything other than a 32x32 PNG pixel sprite frame —
  never SVG vector, never Lottie, never animated GIF, never video
- Pixel art appearing anywhere in the product OTHER than the spider character
  (no pixel UI chrome, no pixel typography, no CRT-grain backgrounds, no
  pixel decoration). The pixel/editorial contrast only works because pixel
  is rare and unambiguous. See DESIGN.md "Two visual languages."

## Voice (DESIGN.md)
Hanus from Spaceman. Patient, unhurried, names what the user will not name themselves.
Never flatters. Never fabricates. Never ranks against strangers. When uncertain, says so.

Tone calibration examples in `~/.gstack/projects/TalamntiClaudeCodeApr29/sushbot-unknown-design-20260429-175242.md`
under the "Tone calibration — examples" section.

## Operator manual (per-ATS protocols)
Per-ATS optimization protocols (Workday, Lever, Greenhouse, BambooHR, TalentNest,
Gem, Teamtailor, Humi) live in the user's existing archive at:
`/Users/sushbot/Documents/Talanti3cowork/Talanti_Archive_005715/user_library/style_preferences.md`

Reference this file when the implementation needs to make per-platform decisions
(weight, parser tier, submit-time checklist).

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → invoke /investigate
- QA/testing site behavior → invoke /qa or /qa-only
- Code review/diff check → invoke /review
- Visual polish → invoke /design-review
- Ship/deploy/PR → invoke /ship or /land-and-deploy
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
