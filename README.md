# Meus Mangás

Leitor dos PDFs/CBZ da pasta `Mangas` do Google Drive, com registro de onde você parou.

## Configurar

1. Publique esta pasta em uma hospedagem estática com HTTPS (Netlify, Cloudflare Pages ou GitHub Pages).
2. Em https://console.cloud.google.com crie um projeto e ative a **Google Drive API**.
3. Em **Google Auth Platform**, escolha público **Externo**, deixe em **Teste** e inclua seu e-mail como usuário de teste.
4. Crie um **cliente OAuth** do tipo **Aplicativo da Web** e informe o endereço publicado em **Origens JavaScript autorizadas** (só o começo, ex.: `https://meusite.netlify.app`).
5. Cole o ID do cliente em `config.js` e publique de novo.

Para gerar o APK depois: https://www.pwabuilder.com com o endereço publicado.
