import type { Replay } from '@tickback/protocol';
import { parseReplay, ReplayError } from '@tickback/protocol';
import { runSmoke } from '@tickback/sim';
import { Application } from 'pixi.js';
import { fingerprint } from './build.js';
import { desyncReport } from './debug/desync-report.js';
import { type Quality, quality, setQuality } from './fx/quality.js';
import { arenaFor, characters, DEFAULT_MAP, maps } from './game/content.js';
import { teamOf } from './game/rules.js';
import { runScenario } from './game/scenario.js';
import { LocalMatch } from './modes/local.js';
import { OnlineMatch } from './modes/online.js';
import { ReplayViewer } from './modes/replay.js';
import { WatchedMatch } from './modes/watch.js';
import { fetchInviteIce, MatchmakerClient, matchmakerUrl } from './net/matchmaker.js';
import { matchChannel } from './net/webrtc.js';
import { downloadJson, stamp } from './ui/files.js';
import { listenToInput, setCharacter } from './ui/input.js';
import { type Peer, peerFrame } from './ui/peer.js';
import { ArenaView, COLORS, HEADER } from './ui/view.js';

const TICK_MS = 1000 / 60;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  controls: $<HTMLElement>('controls'),
  opponent: $<HTMLSelectElement>('opponent'),
  latency: $<HTMLInputElement>('latency'),
  jitter: $<HTMLInputElement>('jitter'),
  loss: $<HTMLInputElement>('loss'),
  delay: $<HTMLSelectElement>('delay'),
  debug: $<HTMLInputElement>('debug'),
  restart: $<HTMLButtonElement>('restart'),
  playOnline: $<HTMLButtonElement>('play-online'),
  online: $<HTMLElement>('online'),
  status: $<HTMLElement>('online-status'),
  invite: $<HTMLInputElement>('invite'),
  copy: $<HTMLButtonElement>('copy-invite'),
  inviteBox: $<HTMLElement>('invite-box'),
  watchLink: $<HTMLInputElement>('watch-link'),
  copyWatch: $<HTMLButtonElement>('copy-watch'),
  watchBox: $<HTMLElement>('watch-box'),
  onlineCharacter: $<HTMLElement>('online-character-label'),
  downloadReplay: [
    $<HTMLButtonElement>('download-replay'),
    $<HTMLButtonElement>('online-download-replay'),
  ],
  watchReplay: $<HTMLButtonElement>('watch-replay'),
  replayFile: $<HTMLInputElement>('replay-file'),
  desyncReport: $<HTMLButtonElement>('desync-report'),
  replay: $<HTMLElement>('replay'),
  replayStatus: $<HTMLElement>('replay-status'),
  replayPause: $<HTMLButtonElement>('replay-pause'),
  replaySpeed: $<HTMLSelectElement>('replay-speed'),
  map: $<HTMLSelectElement>('map'),
  findMatch: $<HTMLButtonElement>('find-match'),
  cancelSearch: $<HTMLButtonElement>('cancel-search'),
  mmMode: $<HTMLSelectElement>('mm-mode'),
};

for (const [i, m] of maps.entries())
  ui.map.add(new Option(m.name, String(i), i === DEFAULT_MAP, i === DEFAULT_MAP));
const mapIndex = () => Number(ui.map.value);

// Effects quality: per player, saved in the browser, never part of the game.
const qualityPickers = [...document.querySelectorAll<HTMLSelectElement>('select.quality')];
for (const picker of qualityPickers) {
  picker.value = quality();
  picker.addEventListener('change', () => {
    for (const other of qualityPickers) other.value = picker.value;
    setQuality(picker.value as Quality);
  });
}

// Character pickers (local and online stay in step). The choice travels as input, so it works
// the same online and in replays; the rules apply it during warm-up or at the next respawn.
const pickers = [...document.querySelectorAll<HTMLSelectElement>('select.character')];
for (const picker of pickers) {
  for (const [i, c] of characters.entries()) picker.add(new Option(c.name, String(i)));
  picker.addEventListener('change', () => {
    for (const other of pickers) other.value = picker.value;
    setCharacter(Number(picker.value));
  });
}

const params = new URLSearchParams(location.search);
const brokerParam = params.get('broker');

let local: LocalMatch | null = null;
let online: OnlineMatch | null = null;
let watched: WatchedMatch | null = null;
/** Matchmaker to queue on: a local one via `?mm=localhost:port`, or the one set at build time. */
const mmUrl = matchmakerUrl(params.get('mm'), import.meta.env.VITE_MATCHMAKER_URL);
let mm: MatchmakerClient | null = null;
/** Every player of a matchmaker match must use the same input delay: it is part of the agreed settings. */
const RANKED_DELAY = 2;
let viewer: ReplayViewer | null = null;

/** The peer whose match is on screen as "you" (local demo: player 1). */
const currentPeer = (): Peer | null => local?.peers[0] ?? online?.peer ?? null;
const currentRecorder = () => local?.recorder ?? online?.recorder ?? null;

// Exposed for the e2e checks (e2e/*.spec.ts).
(window as unknown as { tickback: object }).tickback = {
  runSmoke,
  runScenario,
  online: () =>
    online && {
      phase: online.phase,
      frame: online.peer?.session.frame ?? 0,
      desync: online.peer?.session.desync ?? null,
      checksums: [...online.checksums],
      scoreToWin: online.config?.scoreToWin ?? 0,
      spectators: online.spectators,
    },
  watch: () =>
    watched && {
      phase: watched.phase,
      frame: watched.session?.frame ?? 0,
      behind: watched.session?.behind ?? 0,
      verified: watched.session?.verified ?? 0,
      mismatch: watched.session?.mismatch ?? null,
    },
  replayStatus: () => viewer?.status ?? null,
};

const readConditions = () => ({
  latencyMs: Number(ui.latency.value),
  jitterMs: Number(ui.jitter.value),
  lossRate: Number(ui.loss.value) / 100,
});

async function main(): Promise<void> {
  listenToInput();
  const stage = $<HTMLElement>('stage');
  const app = new Application();
  await app.init({ resizeTo: stage, background: '#16141c', antialias: true });
  stage.appendChild(app.canvas);

  let views: ArenaView[] = [];
  const setViews = (next: ArenaView[]) => {
    for (const v of views) app.stage.removeChild(v.root);
    views = next;
    for (const v of views) app.stage.addChild(v.root);
    layout();
  };
  const layout = (): void => {
    const sw = app.screen.width;
    const sh = app.screen.height;
    const side = views.length > 1 && sw / sh > 1.25;
    const n = views.length;
    const cw = side ? sw / n : sw;
    const ch = side || n === 1 ? sh : sh / n;
    views.forEach((v, i) => {
      const scale = Math.min((cw - 24) / v.width, (ch - 16) / (v.height + HEADER));
      v.root.scale.set(scale);
      v.root.position.set(
        (side ? i * cw : 0) + (cw - v.width * scale) / 2,
        (side || n === 1 ? 0 : i * ch) + (ch - (v.height + HEADER) * scale) / 2,
      );
    });
  };
  app.renderer.on('resize', layout);

  const startLocal = () => {
    leaveMatchmaker();
    local?.close();
    const team = ui.opponent.value === '3v3' ? 3 : ui.opponent.value === '2v2' ? 2 : 1;
    local = new LocalMatch(readConditions(), Number(ui.delay.value), mapIndex(), team * 2);
    const other = Math.ceil(local.players / 2) + 1;
    setViews([
      new ArenaView(
        local.players > 2 ? 'Your screen · team A' : 'Your screen · player 1',
        COLORS[0] as number,
        local.config,
      ),
      new ArenaView(
        local.players > 2
          ? `An opponent's screen · team B, player ${other}`
          : "Opponent's screen · player 2",
        COLORS[1] as number,
        local.config,
      ),
    ]);
  };

  const startReplay = async (file: File) => {
    try {
      const next = new ReplayViewer(parseReplay(JSON.parse(await file.text())));
      local?.close();
      local = null;
      viewer = next;
      ui.controls.hidden = true;
      ui.replay.hidden = false;
      const view = new ArenaView(
        `Replay · ${next.config.mapName} · ${file.name}`,
        0xf1edf5,
        next.config,
      );
      view.banner = '';
      setViews([view]);
      ui.replayStatus.dataset.kind = viewer.sameBuild ? 'info' : 'error';
    } catch (error) {
      const message = error instanceof ReplayError ? error.message : 'This file is not a replay.';
      alertInStatus(message);
    }
  };
  const alertInStatus = (message: string) => {
    ui.replay.hidden = false;
    ui.replayStatus.textContent = message;
    ui.replayStatus.dataset.kind = 'error';
  };

  const startOnline = async (joinId: string | null) => {
    local?.close();
    local = null;
    ui.controls.hidden = true;
    ui.online.hidden = false;
    let view = new ArenaView('Online match', 0xf1edf5, arenaFor(joinId ? DEFAULT_MAP : mapIndex()));
    setViews([view]);
    const { peerJsSignaling, parseBroker } = await import('./net/peerjs-signaling.js');
    // With a matchmaker, invite matches get its TURN relay too (symmetric NATs).
    const iceServers = mmUrl ? await fetchInviteIce(mmUrl) : null;
    const signaling = peerJsSignaling(parseBroker(brokerParam), {
      ...(iceServers ? { iceServers } : {}),
      relay: params.get('relay') === '1',
    });
    const events = {
      phase(phase: string, message: string, isError?: boolean) {
        ui.status.textContent = message;
        ui.status.dataset.kind = isError ? 'error' : phase === 'playing' ? 'ok' : 'info';
        view.banner = phase === 'playing' ? '' : message;
        if (phase === 'playing' && online?.peer) {
          const me = online.peer.session.localPlayer;
          if (online.config && online.config !== view.config) {
            // The guest learns the map from the host's welcome.
            view = new ArenaView('', 0xf1edf5, online.config);
            setViews([view]);
          }
          view.title = `You · player ${me + 1} · ${view.config.mapName}`;
          ui.inviteBox.hidden = true;
        }
      },
      invite(id: string) {
        const url = new URL(location.href);
        url.search = '';
        url.searchParams.set('join', id);
        if (brokerParam) url.searchParams.set('broker', brokerParam);
        ui.invite.value = url.toString();
        ui.inviteBox.hidden = false;
        url.searchParams.delete('join');
        url.searchParams.set('watch', id);
        ui.watchLink.value = url.toString();
        ui.watchBox.hidden = false;
      },
    };
    online = joinId
      ? OnlineMatch.join(signaling, events, joinId, { fingerprint })
      : OnlineMatch.host(signaling, events, {
          fingerprint,
          inputDelay: Number(ui.delay.value),
          mapIndex: mapIndex(),
        });
  };

  /** Watches a live match from a host's watch link. */
  const startWatching = async (id: string) => {
    local?.close();
    local = null;
    ui.controls.hidden = true;
    ui.online.hidden = false;
    ui.onlineCharacter.hidden = true;
    for (const b of ui.downloadReplay) if (b.id === 'online-download-replay') b.hidden = true;
    let view = new ArenaView('Watching', 0xf1edf5, arenaFor(DEFAULT_MAP));
    setViews([view]);
    const { peerJsSignaling, parseBroker } = await import('./net/peerjs-signaling.js');
    const iceServers = mmUrl ? await fetchInviteIce(mmUrl) : null;
    const signaling = peerJsSignaling(parseBroker(brokerParam), {
      ...(iceServers ? { iceServers } : {}),
      relay: params.get('relay') === '1',
    });
    watched = WatchedMatch.start(
      signaling,
      (phase, message, isError) => {
        ui.status.textContent = message;
        ui.status.dataset.kind = isError ? 'error' : phase === 'live' ? 'ok' : 'info';
        view.banner = phase === 'live' ? '' : message;
        if (watched?.config && watched.config !== view.config) {
          view = new ArenaView('', 0xf1edf5, watched.config);
          setViews([view]);
        }
        if (watched?.config) view.title = `Watching · ${view.config.mapName}`;
      },
      id,
      { fingerprint },
    );
  };

  const leaveMatchmaker = () => {
    mm?.close();
    mm = null;
    online?.close();
    online = null;
    ui.cancelSearch.hidden = true;
    ui.controls.hidden = false;
    ui.online.hidden = true;
  };

  const findMatch = async () => {
    if (!mmUrl) return;
    local?.close();
    local = null;
    ui.controls.hidden = true;
    ui.online.hidden = false;
    ui.inviteBox.hidden = true;
    ui.cancelSearch.hidden = false;
    let view = new ArenaView('Find match', 0xf1edf5, arenaFor(DEFAULT_MAP));
    setViews([view]);
    const say = (message: string, kind: 'info' | 'ok' | 'error' = 'info') => {
      ui.status.textContent = message;
      ui.status.dataset.kind = kind;
      view.banner = kind === 'ok' ? '' : message;
    };
    say('Connecting to the matchmaker…');
    let client: MatchmakerClient;
    try {
      client = await MatchmakerClient.connect(mmUrl, {
        game: 'tickback-arena',
        build: fingerprint,
      });
    } catch (error) {
      say((error as Error).message, 'error');
      return;
    }
    mm = client;
    const me = client.you;
    let since = 0;
    const timer = setInterval(() => {
      if (!since || online) return;
      const s = Math.floor((Date.now() - since) / 1000);
      say(
        `Searching for an opponent… ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · your rating ${me.rating} ±${me.rd}`,
      );
    }, 1000);
    client.on((m) => {
      if (m.t === 'queued') {
        since = Date.now();
        say(`Searching for an opponent… · your rating ${me.rating} ±${me.rd}`);
      } else if (m.t === 'error') {
        clearInterval(timer);
        if (!online || online.phase !== 'playing') say(m.message, 'error');
      } else if (m.t === 'match') {
        clearInterval(timer);
        ui.cancelSearch.hidden = true;
        const players = m.players.length;
        const myTeam = teamOf(m.you, players);
        const rivals = m.players.filter((_, i) => teamOf(i, players) !== myTeam);
        const versus = rivals.map((p) => `${p.name} (${p.rating})`).join(', ');
        const mapIndex = m.seed % maps.length;
        view = new ArenaView(`vs ${versus}`, 0xf1edf5, arenaFor(mapIndex));
        setViews([view]);
        // One WebRTC channel per other player (a mesh); the lower index offers.
        const links = m.players
          .map((_, other) => other)
          .filter((other) => other !== m.you)
          .map(
            (other) =>
              [
                other,
                matchChannel(client, m.match, m.you, other, {
                  ...(m.iceServers ? { iceServers: m.iceServers } : {}),
                  relay: params.get('relay') === '1',
                }),
              ] as const,
          );
        let reported = false;
        const report = (replay: Replay | null) => {
          if (reported || !replay) return;
          reported = true;
          client.send({ t: 'result', match: m.match, replay });
        };
        online = OnlineMatch.matched(
          {
            channels: new Map(links.map(([other, link]) => [other, link.channel])),
            close() {
              for (const [, link] of links) link.close();
              if (!reported) client.send({ t: 'leave-match', match: m.match });
            },
          },
          {
            phase(phase, message, isError) {
              say(message, isError ? 'error' : phase === 'playing' ? 'ok' : 'info');
              if (phase === 'playing') {
                const side =
                  players > 2 ? `team ${myTeam === 0 ? 'A' : 'B'}` : `player ${m.you + 1}`;
                view.title = `You · ${side} vs ${rivals.map((p) => p.name).join(', ')} · ${view.config.mapName}`;
              }
            },
            finished(winner, replay) {
              report(replay);
              view.banner =
                winner === myTeam
                  ? 'You win! Checking the result…'
                  : 'You lose. Checking the result…';
            },
            opponentLeft: report,
          },
          { fingerprint, inputDelay: RANKED_DELAY, you: m.you, players, seed: m.seed, mapIndex },
        );
      } else if (m.t === 'match-ended') {
        const before = me.rating;
        const after = m.rating?.rating;
        const change =
          after === undefined
            ? ''
            : ` Rating ${after} (${after >= before ? '+' : ''}${after - before}).`;
        const text: Record<string, string> = {
          verified: `Result verified.${change}`,
          forfeit: `Your opponent left: you win by forfeit.${change}`,
          void: `The match was voided${m.detail ? `: ${m.detail}` : ''}. Ratings did not change.`,
          timeout: 'The match timed out. Ratings did not change.',
          left: 'Your opponent left the match.',
        };
        say(text[m.reason] ?? 'The match ended.', m.reason === 'void' ? 'error' : 'info');
      }
    });
    client.send({ t: 'queue', mode: ui.mmMode.value });
  };

  const outputs = () => {
    const c = readConditions();
    $('latency-out').textContent = `${c.latencyMs} ms`;
    $('jitter-out').textContent = `±${c.jitterMs} ms`;
    $('loss-out').textContent = `${Math.round(c.lossRate * 100)}%`;
    if (local) local.net.conditions = c;
  };
  for (const el of [ui.latency, ui.jitter, ui.loss]) el.addEventListener('input', outputs);
  ui.delay.addEventListener('change', startLocal);
  ui.map.addEventListener('change', startLocal);
  ui.opponent.addEventListener('change', startLocal);
  document.getElementById('character')?.addEventListener('change', startLocal);
  ui.restart.addEventListener('click', startLocal);
  ui.playOnline.addEventListener('click', () => void startOnline(null));
  $('mm-controls').hidden = !mmUrl;
  ui.findMatch.addEventListener('click', () => void findMatch());
  ui.cancelSearch.addEventListener('click', startLocal);
  ui.copyWatch.addEventListener('click', async () => {
    await navigator.clipboard.writeText(ui.watchLink.value).catch(() => ui.watchLink.select());
    ui.copyWatch.textContent = 'Copied';
    setTimeout(() => {
      ui.copyWatch.textContent = 'Copy watch link';
    }, 1500);
  });
  ui.copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(ui.invite.value).catch(() => ui.invite.select());
    ui.copy.textContent = 'Copied';
    setTimeout(() => {
      ui.copy.textContent = 'Copy link';
    }, 1500);
  });
  addEventListener('beforeunload', () => {
    online?.close();
    mm?.close();
  });

  for (const button of ui.downloadReplay) {
    button.addEventListener('click', () => {
      const replay = currentRecorder()?.toReplay();
      if (replay) downloadJson(`tickback-replay-${stamp()}.json`, replay);
    });
  }
  ui.watchReplay.addEventListener('click', () => ui.replayFile.click());
  ui.replayFile.addEventListener('change', () => {
    const file = ui.replayFile.files?.[0];
    if (file) void startReplay(file);
    ui.replayFile.value = '';
  });
  ui.replayPause.addEventListener('click', () => {
    if (!viewer) return;
    viewer.paused = !viewer.paused;
    ui.replayPause.textContent = viewer.paused ? 'Play' : 'Pause';
  });
  ui.replaySpeed.addEventListener('change', () => {
    if (viewer) viewer.speed = Number(ui.replaySpeed.value);
  });
  ui.desyncReport.addEventListener('click', () => {
    const peer = currentPeer();
    const replay = currentRecorder()?.toReplay();
    if (peer && replay) {
      downloadJson(
        `tickback-desync-${stamp()}.json`,
        desyncReport(peer, replay, fingerprint, navigator.userAgent),
      );
    }
  });

  // Buttons start disabled in the HTML: clicks before this point would be lost.
  for (const b of [ui.playOnline, ui.findMatch, ui.watchReplay, ...ui.downloadReplay])
    b.disabled = false;

  const joinId = params.get('join');
  const watchId = params.get('watch');
  if (joinId) void startOnline(joinId);
  else if (watchId) void startWatching(watchId);
  else startLocal();
  outputs();

  let acc = 0;
  let last = performance.now();
  const simulate = () => {
    const now = performance.now();
    acc += Math.min(250, now - last);
    last = now;
    while (acc >= TICK_MS) {
      acc -= TICK_MS;
      local?.tick(ui.opponent.value === 'human' ? 'human' : 'bot', views);
      if (views[0]) online?.tick(views[0], now);
      watched?.tick();
      viewer?.tick();
    }
  };
  // `?render=0`: simulation and network only, nothing drawn. For automated tests on
  // machines without a GPU, where drawing several pages at once would starve the game.
  if (params.get('render') === '0') {
    app.stop();
    setInterval(simulate, TICK_MS / 2);
    return;
  }
  app.ticker.add(() => {
    simulate();
    if (local) {
      views.forEach((v, i) => {
        const peer = local?.shown[i];
        v.draw(peer ? peerFrame(peer) : null, ui.debug.checked);
      });
    } else if (watched) {
      views[0]?.draw(watched.frame(), ui.debug.checked);
    } else if (viewer) {
      views[0]?.draw(viewer.frame(), ui.debug.checked);
      const status = viewer.sameBuild
        ? viewer.status
        : `Recorded by a different version. ${viewer.status}`;
      if (ui.replayStatus.textContent !== status) ui.replayStatus.textContent = status;
    } else {
      views[0]?.draw(online?.peer ? peerFrame(online.peer) : null, ui.debug.checked);
    }
    ui.desyncReport.hidden = !currentPeer()?.session.desync;
  });
}

void main();
