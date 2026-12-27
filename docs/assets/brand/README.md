# PATTY — identidade visual

Símbolo: **o P que conversa** — balão de fala em gradiente violeta→lilás englobando um P
arredondado em negativo, pontinhos de "digitando" na barriga do P e moeda cunhada no
canto inferior direito.

Todos os arquivos deste pacote derivam da mesma imagem-fonte aprovada
(`patty-source-1600.png`), sem redesenho — a cauda do balão é a do original.

## Arquivos
- `patty-source-1600.png` — imagem-fonte aprovada, maior resolução
- `patty-icon-512.png` — avatar / social / marketplace
- `patty-icon-192.png`, `patty-icon-180.png` — PWA / apple-touch-icon
- `patty-icon-48.png`, `patty-icon-32.png`, `patty-icon-16.png` — favicon PNG
- `favicon.ico` — favicon clássico (16/32/48)

## Cores (aproximadas da fonte)
- Fundo: azul-marinho profundo ~`#14103d`
- Balão: gradiente violeta ~`#6d28e8` → lilás ~`#c9a7f5`
- Acento: verde-menta ~`#6ee7b7`

## Uso sugerido
- UI: `<link rel="icon" href="/ui/assets/favicon.ico">` + apple-touch-icon `/ui/assets/patty-icon-180.png`
- GitHub/marketplace: `patty-icon-512.png`
- Em tamanhos ≤32px a moeda vira ponto de acento — comportamento esperado.

`ui/icons/` guarda cópias de `favicon.ico` e `patty-icon-180.png`: o pacote npm leva `ui/`, não `docs/`.
