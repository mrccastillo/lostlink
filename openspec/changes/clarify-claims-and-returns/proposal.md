## Why

Members need to know how to claim an item they recognize in Discover, including when their wording differs from the finder's. The ownership form hides its required-field labels and only explains its character limits after validation fails. The Discover search input and claim textareas use the global blue focus outline. The dashboard renders Completed returns as a count in a paragraph, while the other cards are links.

## What Changes

- Explain direct claims, suggested matches, and published finder responses in Discover. Give members a way to browse found items from My matches even when they have no suggestions or no open lost reports.
- Label both required ownership questions inline and show the existing character limits before entry.
- Apply the LostLink focus style to Discover search and the ownership textareas.
- Link Completed returns to the existing fulfilled-claims view and identify that view as completed returns.

## Capabilities

### New Capabilities

- `member-claim-guidance` covers how members find a claimable item and complete the ownership form.
- `admin-completed-returns` covers navigation from the dashboard to recorded handoffs.

## Impact

This proposal refines the behavior described in the [PRD](../../../PRD.md). It uses the current matching, claim, and return workflows and introduces no routes or database migrations. Update the PRD and README alongside implementation so members and staff have consistent guidance.
