# Vito Chess

Aplicativo desktop de xadrez online feito para jogar contra amigos e convidar espectadores **direto pelo próprio programa** (sem precisar abrir navegador), com visual preto e branco e papéis de parede do **Ulquiorra (Bleach)**.

## Como enviar para seus amigos (sem precisar mandar pastas)

Você tem **duas opções** em `dist/`, e em ambas basta enviar **um único arquivo `.exe`**:

1. **`Vito Chess.exe` (versão portátil)**:
   - Basta mandar só esse arquivo [Vito Chess.exe](file:///C:/Users/donna/.gemini/antigravity/scratch/xadrez-online/dist/Vito%20Chess.exe).
   - A pessoa dá dois cliques e já joga, sem instalar nada e sem precisar de nenhuma pasta extra.
2. **`Vito Chess Setup.exe` (instalador padrão do Windows)**:
   - Basta mandar só esse arquivo [Vito Chess Setup.exe](file:///C:/Users/donna/.gemini/antigravity/scratch/xadrez-online/dist/Vito%20Chess%20Setup.exe).
   - Ele instala o aplicativo no Windows, permite escolher a pasta, cria atalho na Área de Trabalho e no Menu Iniciar, e inclui desinstalador.

## Enviar por Link (sem limite de MB do Discord/WhatsApp)

Como o instalador tem ~133 MB (maior que o limite gratuito de envio de arquivos em apps como o Discord), você pode gerar um link direto de download na hora:

1. Dê dois cliques em [Compartilhar-Setup.bat](file:///C:/Users/donna/.gemini/antigravity/scratch/xadrez-online/Compartilhar-Setup.bat) (ou rode `npm.cmd run share:setup`).
2. O script cria uma página segura de download com link direto (`https://...trycloudflare.com/baixar/setup`) e já copia o link automaticamente para você colar no WhatsApp/Discord.
3. Mantenha a janela aberta apenas enquanto o seu amigo baixa o Setup; depois pode fechar.

*(Se quiser um link permanente 24h mesmo com o seu PC desligado, basta subir o `Vito Chess Setup.exe` uma única vez para **GitHub Releases**, **Google Drive** ou **MediaFire** e mandar o link de lá.)*

## Recursos

- **Aplicativo próprio**: abre direto em uma janela nativa no Windows, sem depender de navegador ou instalação de Node.js.
- **Tema Preto e Branco + Ulquiorra**: tabuleiro monocromático de alto contraste e seletor de fundo no topo direito (`Ulquiorra I`, `Ulquiorra II`, `Ulquiorra III` e `Preto Puro`).
- **Conexão online rápida**: clique em **Criar Sala Online**, copie o código de convite (`codigo#SALA` para jogar ou `codigo#SALA:spec` para assistir) e mande para seu amigo colar direto no Vito Chess (ou use o **Link Web** no celular/navegador).
- **Senha opcional por sala**: proteja sua sala com senha para que só entre quem você convidar.
- **Espectadores ilimitados**: amigos podem assistir em tempo real, ver os lances, os relógios e conversar no chat.

## Como usar

1. Abra o **Vito Chess**.
2. Digite seu apelido.
3. **Para criar uma sala:**
   - Escolha suas peças, o controle de tempo e (se quiser) uma senha.
   - Clique em **Criar Sala Online**.
   - Clique em **Copiar Convite (Jogar)** ou **Convite Espectador** e envie para os seus amigos.
4. **Para entrar na sala de um amigo:**
   - Cole o código de convite (ou o Link Web) no campo **Código de convite ou link**, digite a senha (se houver) e clique em **Entrar para Jogar** ou **Assistir como Espectador**.

## Desenvolvimento e geração dos executáveis

```bash
npm.cmd install
npm.cmd start
```

- Gerar versão portátil (`dist/Vito Chess.exe`): `npm.cmd run build:exe`
- Gerar instalador Setup (`dist/Vito Chess Setup.exe`): `npm.cmd run build:setup`
