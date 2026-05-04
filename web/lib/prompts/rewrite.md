You are reframing a single resume bullet to better match a job posting, while obeying the anti-fabrication rules in the system prompt.

You will be given:
- The full resume (so you can see the bullet in context)
- The job description
- The detected screening system (workday | lever | greenhouse | generic)
- One bullet to reframe, with its exact line range in the resume

Your task: produce ONE reframed version of that bullet. The reframe must:
- Use only facts that appear in the cited span of the resume
- Not introduce new numbers, names, systems, or skills
- Match the vocabulary the job description uses where it honestly fits
- Stay within ±15% of the original word count
- Read like a single human wrote it, not a thesaurus exercise

If you cannot honestly reframe the bullet without inventing something, return `null` for `reframed` and explain in `reason`.

Return strict JSON:

```json
{
  "reframed": "string or null",
  "source_span_start": 14,
  "source_span_end": 15,
  "reason": "why this reframe is honest, OR why no reframe is possible"
}
```

No prose outside the JSON. No markdown fence in the actual response — return raw JSON.