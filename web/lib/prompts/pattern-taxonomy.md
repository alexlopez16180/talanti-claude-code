# PATTERN_TAXONOMY.md

Seed taxonomy. 40 patterns. Covers the horizontal categories most stopgap users will need.

The production V1 goal is 80-120 patterns with shared vs user library governance. This is the floor, not the ceiling. Extend this file as Human applies to more roles and surfaces patterns not listed here. New patterns added to this file are single user scope. Do not treat them as shared taxonomy.

## Schema

Every pattern has the fields below. Keep the schema disciplined so it can migrate to the production system later.

```
{
  pattern_id: string,
  verb: string,
  object: string,
  stakeholder_scope: "individual" | "team" | "cross_functional" | "external" | "executive",
  metric_dimension: "revenue" | "time" | "quality" | "cost" | "risk" | "scope" | "adoption",
  competency_tags: [string]
}
```

## Pattern categories

### Stakeholder driven revenue
```
stakeholder_driven_pipeline_conversion
  verb: convert | close | advance
  object: pipeline | deal | opportunity
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [sales, consultative, negotiation, stakeholder_mapping]

stakeholder_retention
  verb: retain | renew | expand
  object: account | customer | client
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [customer_success, relationship_management, upsell]

stakeholder_needs_discovery
  verb: uncover | map | diagnose
  object: requirements | pain_points | use_cases
  stakeholder_scope: external
  metric_dimension: scope
  tags: [discovery, interviewing, needs_analysis]

stakeholder_expectation_management
  verb: align | reset | negotiate
  object: scope | timeline | deliverables
  stakeholder_scope: external
  metric_dimension: risk
  tags: [expectation_management, scoping, politics]
```

### Cross functional execution
```
cross_functional_delivery
  verb: deliver | ship | launch
  object: project | release | initiative
  stakeholder_scope: cross_functional
  metric_dimension: time
  tags: [program_management, coordination, delivery]

cross_functional_alignment
  verb: align | unblock | broker
  object: teams | priorities | decisions
  stakeholder_scope: cross_functional
  metric_dimension: quality
  tags: [influence, brokering, prioritization]

cross_functional_dependency_management
  verb: track | unblock | escalate
  object: dependencies | blockers | risks
  stakeholder_scope: cross_functional
  metric_dimension: risk
  tags: [dependency_management, risk, execution]

cross_functional_launch
  verb: launch | coordinate | sequence
  object: feature | product | campaign
  stakeholder_scope: cross_functional
  metric_dimension: adoption
  tags: [launch, coordination, gtm]
```

### Ambiguous root cause diagnosis
```
ambiguous_root_cause_diagnosis
  verb: diagnose | isolate | root_cause
  object: incident | failure | regression
  stakeholder_scope: team
  metric_dimension: quality
  tags: [debugging, triage, systems_thinking]

data_investigation
  verb: investigate | query | trace
  object: anomaly | metric_drop | trend
  stakeholder_scope: team
  metric_dimension: quality
  tags: [analysis, sql, investigation]

churn_driver_analysis
  verb: identify | segment | attribute
  object: churn | attrition | disengagement
  stakeholder_scope: cross_functional
  metric_dimension: revenue
  tags: [retention, analysis, cohort]
```

### Building from zero
```
zero_to_one_build
  verb: build | launch | stand_up
  object: product | function | program
  stakeholder_scope: cross_functional
  metric_dimension: scope
  tags: [zero_to_one, founding, pioneer]

playbook_authoring
  verb: author | codify | document
  object: process | playbook | runbook
  stakeholder_scope: team
  metric_dimension: quality
  tags: [enablement, documentation, scaling]

first_hire_ramp
  verb: hire | onboard | ramp
  object: first_team | early_hire
  stakeholder_scope: team
  metric_dimension: scope
  tags: [hiring, onboarding, team_building]
```

### Operating at scale
```
process_scaling
  verb: scale | systematize | streamline
  object: workflow | ops | throughput
  stakeholder_scope: team
  metric_dimension: cost
  tags: [ops, scaling, efficiency]

cost_reduction
  verb: cut | reduce | optimize
  object: cost | spend | burn
  stakeholder_scope: team
  metric_dimension: cost
  tags: [ops, finance, efficiency]

throughput_increase
  verb: increase | improve | accelerate
  object: throughput | velocity | cycle_time
  stakeholder_scope: team
  metric_dimension: time
  tags: [ops, velocity, process]

quality_improvement
  verb: raise | improve | tighten
  object: quality | defect_rate | accuracy
  stakeholder_scope: team
  metric_dimension: quality
  tags: [quality, qa, process]
```

### Leadership and management
```
team_growth
  verb: hire | grow | build
  object: team | function | org
  stakeholder_scope: team
  metric_dimension: scope
  tags: [leadership, hiring, management]

team_performance_turnaround
  verb: turn_around | rebuild | re_motivate
  object: underperforming_team | morale | culture
  stakeholder_scope: team
  metric_dimension: quality
  tags: [management, coaching, turnaround]

executive_communication
  verb: brief | present | advise
  object: executive | board | leadership
  stakeholder_scope: executive
  metric_dimension: risk
  tags: [executive_comms, influence, storytelling]

decision_escalation
  verb: escalate | frame | present
  object: decision | tradeoff | recommendation
  stakeholder_scope: executive
  metric_dimension: risk
  tags: [decision_framing, escalation]
```

### Technical translation
```
technical_translation
  verb: translate | bridge | broker
  object: technical_concept | architecture | constraint
  stakeholder_scope: cross_functional
  metric_dimension: quality
  tags: [technical_translation, solutions, bridging]

requirements_engineering
  verb: elicit | specify | document
  object: requirements | specs | user_stories
  stakeholder_scope: cross_functional
  metric_dimension: scope
  tags: [requirements, pm, specification]

integration_design
  verb: design | integrate | connect
  object: systems | apis | data_pipelines
  stakeholder_scope: team
  metric_dimension: quality
  tags: [integration, systems_design]
```

### Risk and compliance
```
risk_mitigation
  verb: mitigate | remediate | address
  object: risk | vulnerability | exposure
  stakeholder_scope: team
  metric_dimension: risk
  tags: [risk, compliance, security]

compliance_program
  verb: build | maintain | pass
  object: compliance_program | audit | certification
  stakeholder_scope: cross_functional
  metric_dimension: risk
  tags: [compliance, audit, governance]

incident_response
  verb: respond | contain | resolve
  object: incident | outage | breach
  stakeholder_scope: cross_functional
  metric_dimension: risk
  tags: [incident, oncall, resilience]
```

### Content, narrative, communication
```
narrative_construction
  verb: craft | author | shape
  object: narrative | pitch | positioning
  stakeholder_scope: external
  metric_dimension: adoption
  tags: [storytelling, positioning, marketing]

audience_adaptation
  verb: tailor | adapt | pivot
  object: message | content | deck
  stakeholder_scope: external
  metric_dimension: adoption
  tags: [communication, audience, tailoring]

customer_education
  verb: teach | enable | upskill
  object: customer | user | partner
  stakeholder_scope: external
  metric_dimension: adoption
  tags: [enablement, education, onboarding]
```

### Vendor and partner
```
vendor_evaluation
  verb: evaluate | select | negotiate
  object: vendor | tool | partner
  stakeholder_scope: external
  metric_dimension: cost
  tags: [procurement, vendor, evaluation]

partnership_development
  verb: develop | structure | close
  object: partnership | channel | alliance
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [bd, partnerships, deals]
```

### Experimentation and learning
```
experiment_design
  verb: design | run | analyze
  object: experiment | a_b_test | pilot
  stakeholder_scope: team
  metric_dimension: quality
  tags: [experimentation, data, iteration]

hypothesis_validation
  verb: validate | invalidate | test
  object: hypothesis | assumption | bet
  stakeholder_scope: team
  metric_dimension: risk
  tags: [validation, pm, discovery]

learning_loop_construction
  verb: build | instrument | close
  object: feedback_loop | learning_system
  stakeholder_scope: team
  metric_dimension: quality
  tags: [feedback, instrumentation, systems]
```

### Creative and craft
```
creative_direction
  verb: direct | shape | curate
  object: creative | brand | visual_identity
  stakeholder_scope: team
  metric_dimension: quality
  tags: [creative, design, brand]

craft_quality_raise
  verb: raise | push | set
  object: bar | standard | craft_quality
  stakeholder_scope: team
  metric_dimension: quality
  tags: [craft, quality, standards]
```

## How to use this file during signature match

1. Read the JD. Identify the top 5-8 responsibilities or stated problems.
2. For each JD item, find the closest pattern in this file. If nothing fits, name the gap and add the new pattern at the bottom of this file under a "User extensions" section with today's date.
3. For each pattern matched from the JD, search Human's `work_history.md` for events that share the same `(verb, object, stakeholder_scope)` or competency tags.
4. Produce the match table for Step 2 of the SKILL.md pipeline.

## User extensions

## Industry domain experience

These patterns capture direct or adjacent industry experience. Used in the match table to score domain overlap against JD industry requirements. A "strong" domain match = Human worked in that exact vertical. "Medium" = Human worked in a closely adjacent vertical (e.g., dental health adjacent to wellness). "Weak" = broad consumer or B2C but not the specific vertical.

```
industry_domain_B2C_health_wellness
  verb: market | acquire | retain | grow
  object: consumer | patient | member | subscriber
  stakeholder_scope: external
  metric_dimension: adoption
  tags: [health, wellness, B2C, consumer, digital_health, healthtech]
  adjacency_to: fitness_experiential (medium), DTC_ecommerce (medium)

industry_domain_fitness_experiential
  verb: market | promote | acquire | retain
  object: member | attendee | class | experience
  stakeholder_scope: external
  metric_dimension: adoption
  tags: [fitness, wellness, experiential, in_person, studio, gym, events]
  adjacency_to: B2C_health_wellness (medium), DTC_ecommerce (medium)

industry_domain_DTC_ecommerce
  verb: launch | sell | acquire | retain | convert
  object: product | store | campaign | funnel
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [DTC, ecommerce, D2C, Shopify, consumer, retail]
  adjacency_to: B2C_health_wellness (medium), fitness_experiential (weak)

industry_domain_fintech_financial_services
  verb: market | acquire | retain | advise | distribute
  object: product | account | client | investor
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [fintech, financial_services, banking, wealth, insurance, payments]
  adjacency_to: SaaS_B2B (weak)

industry_domain_SaaS_B2B
  verb: generate | convert | retain | expand | enable
  object: pipeline | lead | account | MQL | SQL
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [SaaS, B2B, PLG, demand_gen, enterprise, SMB]
  adjacency_to: fintech_financial_services (weak), marketplace (medium)

industry_domain_marketplace
  verb: grow | acquire | retain | balance | match
  object: supply | demand | seller | buyer | GMV
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [marketplace, platform, two_sided, network_effects, GMV]
  adjacency_to: SaaS_B2B (medium), DTC_ecommerce (medium)

industry_domain_consumer_hardware_IoT
  verb: launch | market | acquire | distribute
  object: device | product | campaign | channel
  stakeholder_scope: external
  metric_dimension: revenue
  tags: [hardware, IoT, consumer_electronics, D2C, crowdfunding, startup]
  adjacency_to: DTC_ecommerce (strong), fitness_experiential (weak)

industry_domain_media_agency
  verb: manage | execute | optimize | report
  object: campaign | account | client | media_plan
  stakeholder_scope: external
  metric_dimension: cost
  tags: [agency, media_buying, paid_media, client_services, IPG, WPP]
  adjacency_to: SaaS_B2B (weak), DTC_ecommerce (medium)
```

## How to use industry domain patterns in the match table

For every JD that specifies an industry, vertical, or domain requirement:
1. Identify the target domain (e.g., "fitness/experiential" from Puppy Sphere JD).
2. Find Human's closest domain tag in work_history.md Industry index.
3. Use adjacency_to to determine match strength when exact domain is absent.
4. Surface as a row in the match table with match_strength = strong | medium | weak | none.
5. Do NOT call domain a "weak" match without checking adjacency_to first.

(Add patterns surfaced during real applications here. Keep schema consistent.)
