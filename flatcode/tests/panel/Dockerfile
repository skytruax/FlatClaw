# VS Code on a virtual screen, for the panel tests. Pinned, so that a test that fails today failed for a reason of ours.
FROM node:24.11.1-bookworm
ARG CODE_URL=https://vscode.download.prss.microsoft.com/dbazure/download/stable/b0a88f1ae0e77a6c2f8c67a67ff4f514ab307a97/code-stable-x64-1797317908.tar.gz
ARG CODE_SHA256=ce460d23c1e556c9f14030c19fbd056ca0224f1028c05b8833fcd9933472eac2
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \
      ca-certificates curl git xvfb xauth dbus dbus-x11 procps ripgrep python3 unzip gnome-keyring \
      libnss3 libgtk-3-0 libgbm1 libasound2 libxkbfile1 libsecret-1-0 libxss1 libatk-bridge2.0-0 libcups2 libdrm2 libxshmfence1 \
      fonts-inter fonts-dejavu-core fonts-noto-color-emoji >/dev/null && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL "$CODE_URL" -o /tmp/code.tar.gz && echo "$CODE_SHA256  /tmp/code.tar.gz" | sha256sum --check --status \
 && mkdir -p /opt/code && tar -xzf /tmp/code.tar.gz -C /opt/code --strip-components=1 && rm /tmp/code.tar.gz \
 && mkdir -p /opt/driver && cd /opt/driver && npm init -y >/dev/null && npm install --silent --no-audit --no-fund playwright-core@1.66.0 \
 && mkdir -p /work && chown node:node /work
RUN install -d -m 0700 -o node -g node /shots
USER node
WORKDIR /work
