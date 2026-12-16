// VitePress config for the docs site (built by apps/docs). A plain object, so
// this folder needs no dependencies of its own.
const base = process.env.DOCS_BASE ?? '/';
const demo = process.env.DEMO_URL ?? 'https://jnr-rodrigues.github.io/tickback/';

export default {
  title: 'tickback',
  description: 'Rollback netcode for browser games, in TypeScript.',
  base,
  lang: 'en',
  cleanUrls: true,
  lastUpdated: false,
  srcExclude: ['RELEASING.md', 'design/**', 'adr/**'],
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guides/getting-started' },
      { text: 'API', link: '/api/' },
      { text: 'Play the demo', link: demo },
      { text: 'GitHub', link: 'https://github.com/jnr-rodrigues/tickback' },
    ],
    sidebar: {
      '/guides/': [
        {
          text: 'Start',
          items: [
            { text: 'Getting started', link: '/guides/getting-started' },
            { text: 'API stability', link: '/api-stability' },
          ],
        },
        {
          text: 'Content (the arena)',
          items: [
            { text: 'Adding a map', link: '/guides/adding-a-map' },
            { text: 'Adding a weapon', link: '/guides/adding-a-weapon' },
            { text: 'Characters and abilities', link: '/guides/adding-a-character' },
          ],
        },
        {
          text: 'Game design',
          items: [
            { text: 'Fog of war and shields', link: '/guides/fog-of-war' },
            { text: 'Inputs wider than 32 bits', link: '/guides/wide-inputs' },
            { text: 'Spectators', link: '/guides/spectators' },
          ],
        },
        {
          text: 'Running it',
          items: [
            { text: 'Self-hosting the matchmaker', link: '/guides/self-hosting' },
            { text: 'Matchmaker load test', link: '/benchmarks/matchmaker' },
            { text: 'Arena on a large map', link: '/benchmarks/arena' },
          ],
        },
      ],
    },
    outline: { level: [2, 3] },
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/jnr-rodrigues/tickback' }],
    footer: { message: 'MIT licensed.' },
  },
};
