## ADDED Requirements

### Requirement: Dashboard access to completed returns

The Admin dashboard's **Completed returns** card SHALL show the number of recorded handoffs in the community and link to the authorized, paginated **Completed returns** view of fulfilled claims. Each listed return SHALL open its existing admin claim case and history.

#### Scenario: Administrator opens a completed return

- **WHEN** a verified administrator activates the card by pointer or keyboard after a handoff
- **THEN** `/admin/claims?status=fulfilled` opens with **Completed returns** selected, and the returned item's case links to its handoff history. Pending, approved, rejected, withdrawn, and cancelled claims are excluded.

#### Scenario: No handoffs have been recorded

- **WHEN** the dashboard shows zero completed returns and an administrator activates the card
- **THEN** the completed-returns view opens and explains that recorded handoffs will appear there.

#### Scenario: Unauthorized direct access

- **WHEN** a guest, unverified account, verified member, or account outside the case community requests the list or case directly
- **THEN** existing access controls deny the request without disclosing return records, claim evidence, or contact details.
