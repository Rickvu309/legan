export const FACTORY = {
  build: [
    'evidence-matches-git', 'failed-check-stays-failed', 'missing-command', 'no-sandbox', 'changed-check-is-named', 'no-change', 'fail-then-retry', 'question', 'question-keeps-code', 'question-code-gone', 'question-on-pull-request', 'press-twice',
    'two-computers', 'same-order-two-computers', 'shared-computer', 'expired-account', 'changed-account', 'outdated-agent', 'no-secrets', 'wide-change', 'agent-commits', 'remote-gone', 'repository-removed', 'inputs-stay', 'no-access',
  ],
  stop: [
    'lost-computer', 'stop-races-finish', 'stop-while-working', 'stop-during-check', 'cancel-while-building', 'orphaned-agent', 'revoked-computer', 'disconnected-account', 'paused-computer', 'switched-off', 'factory-access-ends', 'not-on-the-list', 'server-restart',
  ],
  deliver: [
    'failed-deliveries', 'proxy-failures', 'proxy-permission', 'proxy-revoked-mid-run', 'proxy-build', 'proxy-off-at-once', 'deliver', 'lost-answer', 'branch-taken', 'computer-lost-while-delivering',
    'review-then-second-attempt', 'accept-says-what-is-unproved', 'accept-unseen-changes', 'review-twice',
  ],
}
