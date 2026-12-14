<div align="center">

# tickback

**Rollback netcode para jogos multiplayer no navegador, em TypeScript.**

[Demo](https://jnr-rodrigues.github.io/tickback/) · [Roadmap](https://github.com/users/jnr-rodrigues/projects/1) · [Design (EN)](docs/design/2026-12-13-design.md) · [English](README.md)

</div>

> **Status: em desenvolvimento.** A v0.1 (simulação determinística, núcleo de rollback, demo local) foi lançada; a v0.2 traz jogo online entre dois navegadores.

**Teste:** a [demo](https://jnr-rodrigues.github.io/tickback/dev/) abre com dois peers lado a lado na mesma página, ligados por uma rede simulada. Mexa em latência, jitter e perda e veja os rollbacks acontecendo com os checksums batendo. Clique em **Play online** para gerar um link de convite e jogar com alguém em outra máquina.

> O jogo online liga os dois navegadores direto (WebRTC). Os links de convite usam o broker público do PeerJS, só com STUN, e por isso algumas redes (NAT simétrico, firewall corporativo rígido) não conectam por esse caminho. As partidas encontradas pelo [matchmaker](apps/matchmaker) também recebem credenciais de relay TURN quando o matchmaker é configurado com um servidor TURN, e essas conectam nessas redes também.

## O que é?

Jogo online fica ruim quando toda ação espera a rede. O **rollback netcode** (a técnica do GGPO) resolve isso: o jogo de cada jogador roda na hora, com uma _previsão_ do que o outro está fazendo. Quando o comando real chega e a previsão estava errada, o jogo volta alguns frames, refaz com o comando certo e alcança o presente, tudo dentro de um único frame.

Isso só funciona se a simulação for **perfeitamente determinística**: os mesmos comandos precisam gerar exatamente o mesmo estado no Chrome, no Firefox e no Safari. O tickback é um kit construído em volta dessa exigência:

- um **núcleo de rollback agnóstico de jogo**: previsão, snapshots, teste de sincronia e detecção de dessincronia;
- um **núcleo de simulação determinístico e extensível**: matemática de ponto fixo, RNG guardado no estado, hash barato do estado; cada jogo registra suas armas, habilidades, efeitos e terrenos;
- um **sistema de conteúdo por dados** que separa jogabilidade (simulada) de aparência (só renderizada);
- um **matchmaker** com rating Glicko-2, grupos, signaling WebRTC e verificação de replay no servidor;
- um **jogo de exemplo**: arena top-down, de 1x1 a 3x3, P2P no navegador.
- um **segundo exemplo**, [Deflect](examples/deflect): duelo de raquetes em Canvas 2D puro, que usa só a API documentada (um teste garante isso).

## Começando

```sh
pnpm install
pnpm build
pnpm --filter @tickback/example-arena dev
```

## Ambientes

O trabalho segue `branch de trabalho → develop → homolog → master`, sempre por pull request. Cada branch publica a demo em [/dev/](https://jnr-rodrigues.github.io/tickback/dev/), [/hml/](https://jnr-rodrigues.github.io/tickback/hml/) e [produção](https://jnr-rodrigues.github.io/tickback/).

## Contribuindo

Contribuições são bem-vindas (issues e PRs podem ser em português ou inglês). Veja o [CONTRIBUTING.md](CONTRIBUTING.md) e as issues [`good first issue`](https://github.com/jnr-rodrigues/tickback/labels/good%20first%20issue).

## Licença

[MIT](LICENSE)

## Conteúdo

Mapas e armas são arquivos JSON, sem código: veja os guias (em inglês) para [adicionar um mapa](docs/guides/adding-a-map.md) ou [adicionar uma arma](docs/guides/adding-a-weapon.md) ou [adicionar um personagem ou habilidade](docs/guides/adding-a-character.md).

## Documentação

Guias e referência completa da API (em inglês): [jnr-rodrigues.github.io/tickback/docs](https://jnr-rodrigues.github.io/tickback/docs/).
