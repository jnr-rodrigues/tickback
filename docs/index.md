---
layout: home
hero:
  name: tickback
  text: Rollback netcode for browser games
  tagline: Deterministic simulation, WebRTC peer-to-peer, a matchmaker with verified results. All TypeScript.
  actions:
    - theme: brand
      text: Get started
      link: /guides/getting-started
    - theme: alt
      text: API reference
      link: /api/
features:
  - title: Rollback, not lag
    details: Inputs are predicted and corrected by rolling back and resimulating, so play feels local even at 150 ms.
  - title: Same result everywhere
    details: Fixed-point math, binary angles and a seeded RNG make Chromium, Firefox, WebKit and Node agree bit for bit. CI checks it.
  - title: Peer to peer
    details: Players connect directly over WebRTC data channels, 1v1 or in teams over a mesh; TURN when networks are strict.
  - title: A matchmaker you can trust
    details: Glicko-2 queues with parties. Ratings only change after the server re-simulates both players' replays.
---
