---
version: 2
title: Parallel delivery with integration
roles:
  - id: api
    agentId: claude
    worktree: auto
  - id: ui
    agentId: codex
    worktree: auto
  - id: lead
    agentId: claude
steps:
  - id: s1
    kind: prompt
    role: api
    prompt: Build the API
    expect:
      commit: true
      files:
        - src/api/index.ts
      note: true
  - id: s2
    kind: prompt
    role: ui
    prompt: Build the UI
    expect: null
  - id: s3
    kind: collect
    role: lead
    from: [s1, s2]
    after: [s1, s2]
    prompt: Merge both
    integrate:
      into: armadra/wf-feature
      check: true
  - id: s4
    kind: collect
    role: lead
    from: [s3]
    after: [s3]
    prompt: Summarize
    integrate: {}
---
