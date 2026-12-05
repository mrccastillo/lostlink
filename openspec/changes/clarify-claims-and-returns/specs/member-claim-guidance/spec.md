## ADDED Requirements

### Requirement: Claims from Discover and finder responses

LostLink SHALL let a verified member start a claim from an eligible found listing regardless of whether the member has a lost report, a suggested match, or a finder response. An eligible listing is a published, open found report in the member's community submitted by another member. All entry points SHALL submit private ownership proof for staff review under the existing claim policy.

#### Scenario: Member recognizes a found listing in Discover

- **WHEN** a verified member with no lost report opens an eligible found listing in Discover
- **THEN** the listing offers **Claim / verify ownership**, and submitting valid proof creates a pending claim for staff review.

#### Scenario: Member follows a suggested match or finder response

- **WHEN** a member opens an eligible item from **My matches** or opens a published finder response from **My posts**
- **THEN** the claim action opens the same ownership form used by a direct Discover claim, and answers and evidence remain private to the claimant and authorized staff.

#### Scenario: Item becomes unavailable before submission

- **WHEN** a member submits the form after the item is hidden, reserved, or returned
- **THEN** the server declines the submission and preserves the existing case state.

### Requirement: Matching guidance and fallback

**My matches** SHALL explain that suggestions depend on report wording and other signals, that different wording can cause a suggestion to be missed, and that members can claim items directly in Discover. It SHALL offer a **Browse found items** link for members with or without suggestions and with or without an open lost report.

#### Scenario: Reports describe the same item with different words

- **WHEN** a verified member's lost report says “water bottle” and another member's published found report says “insulated flask”, with too little shared item text to qualify for a suggestion
- **THEN** the member can follow **Browse found items**, use the available search or filters to locate the listing, and submit a claim for staff review.

### Requirement: Required question labels and length guidance

The ownership form SHALL show `(required)` beside **Describe a unique identifying detail** and **When and where did you last have this item?**. Each textarea SHALL have a visible and programmatically associated `10–1,500 characters` hint. Additional context and proof uploads SHALL remain visibly optional, and the ownership confirmation SHALL remain required.

#### Scenario: Member reviews the field requirements

- **WHEN** the member opens the form or focuses either required textarea with assistive technology
- **THEN** the question, required status, and character guidance are available before entry.
#### Scenario: A required answer has an invalid length

- **WHEN** a required answer falls outside 10–1,500 characters after trimming
- **THEN** the claim is rejected with field-specific guidance and the other draft values are preserved for retry.

### Requirement: Visible themed focus

The Discover search field and ownership textareas SHALL display a visible, high-contrast focus indicator that matches the existing LostLink palette and remains visible in forced-colors mode.

#### Scenario: Keyboard user moves through the form

- **WHEN** the user tabs into Discover search or any ownership textarea on desktop or a narrow viewport
- **THEN** a single unclipped indicator identifies the focused field, and Tab moves normally to the next control.
