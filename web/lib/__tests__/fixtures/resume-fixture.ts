// Fixed ResumeData for the render snapshot. Stable across runs so the
// golden assertions stay deterministic. If you change this fixture you
// must also update the assertions in pdf-render.test.ts.

import type { ResumeData } from "../../pdf/types";

export const FIXTURE: ResumeData = {
  contact: {
    name: "Jane Q. Doe",
    email: "jane.doe@example.com",
    phone: "(415) 555-0142",
    location: "San Francisco, CA",
    links: [{ label: "linkedin.com/in/janedoe", url: "linkedin.com/in/janedoe" }],
  },
  summary:
    "Engineer with eight years building data platforms for B2B SaaS. Lead-by-doing.",
  experience: [
    {
      company: "Acme Logistics",
      title: "Senior Software Engineer",
      dates: "Jan 2023 — Present",
      location: "San Francisco, CA",
      bullets: [
        "Cut deploy time from 12 weeks to 6 by replacing the monolithic CI pipeline with parallelized Buildkite stages.",
        "Led a four-engineer team to ship the first ML-backed routing service, processing 2M shipments per day.",
        "Reduced p99 latency on the carrier-rates API from 380ms to 95ms via query refactor and Redis warming.",
      ],
    },
    {
      company: "Beta Analytics",
      title: "Software Engineer",
      dates: "Mar 2020 — Dec 2022",
      bullets: [
        "Built the events ingestion service handling 2M/day with at-most-once semantics.",
        "Wrote the schema-evolution tooling that let product teams add fields without coordination meetings.",
      ],
    },
  ],
  skills:
    "TypeScript, Python, Go, React, Postgres, Redis, Kubernetes, AWS (Lambda, S3, RDS), Buildkite, Datadog",
  education: [
    {
      school: "MIT",
      degree: "B.S. Computer Science",
      dates: "2014 — 2018",
    },
  ],
};
