# A Linux machine with no display, where a user installs mdb from npm. Used by scripts/linux.sh.
FROM node:24-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
    libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libgtk-3-0 libgbm1 libasound2 \
    libxcomposite1 libxdamage1 libxrandr2 libxkbcommon0 libpango-1.0-0 libcairo2 libxshmfence1 \
    fonts-dejavu-core procps \
  && rm -rf /var/lib/apt/lists/*
RUN useradd -m reader
USER reader
ENV NPM_CONFIG_PREFIX=/home/reader/.npm-global PATH=/home/reader/.npm-global/bin:$PATH
WORKDIR /home/reader
COPY --chown=reader package.tgz ./
COPY --chown=reader smoke.mjs scripts/
COPY --chown=reader run.ts test/smoke/
RUN npm install -g ./package.tgz
