FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-trixie-slim
# VAAPI drivers enable optional hardware transcoding on Intel and AMD GPUs.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ffmpeg ca-certificates mesa-va-drivers \
	&& if [ "$(dpkg --print-architecture)" = amd64 ]; then apt-get install -y --no-install-recommends intel-media-va-driver; fi \
	&& rm -rf /var/lib/apt/lists/*
WORKDIR /app
# The build bundles every dependency, so no node_modules are needed at runtime.
COPY --from=build /app/build ./build
COPY package.json server.js reset-password.js ./
COPY docker-entrypoint.sh /usr/local/bin/
ENV NODE_ENV=production PORT=8097 CONFIG_DIR=/config CACHE_DIR=/cache MEDIA_DIR=/media
EXPOSE 8097
VOLUME ["/config", "/cache"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
	CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]
