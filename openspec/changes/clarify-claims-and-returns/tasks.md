## 1. Discover and ownership questions

- [x] 1.1 Add guidance and the Found link to My matches across all results and empty states. Add a short staff-review cue to eligible found-item dialogs.
- [x] 1.2 Show inline required and optional labels and associated length hints. Share claim length values between the form and server policy and preserve existing draft and validation behavior.
- [x] 1.3 Apply the themed focus indicator to Discover keyword search and claim textareas. Verify keyboard traversal, narrow viewports, and forced colors.
- [x] 1.4 Cover a direct Discover claim from a member with no lost report in the admin lifecycle browser test. Add a differently worded lost/found pair that produces no suggestion but remains claimable from Found. Cover visible labels, hints, and trimmed-answer validation using the existing claim tests.

## 2. Admin completed returns

- [x] 2.1 Link the Completed returns dashboard card to the fulfilled claim filter. Label the selected view and its empty state, and keep case links and pagination.
- [x] 2.2 Extend the admin lifecycle browser test to open the card and completed case after a handoff. Verify the zero-count link, pending and reserved exclusions, and direct-access restrictions using existing browser and admin-case tests.

## 3. Documentation and verification

- [x] 3.1 Update PRD and README guidance for direct claims, matching limitations, and finding completed returns.
- [x] 3.2 Run the affected unit, integration, and browser tests against isolated fixtures. Run `npm run lint`, `npm run typecheck`, and `npm run build`.
