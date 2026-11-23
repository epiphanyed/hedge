# HedgeDoc 1.10.3 menmen custom — multi-stage (Node 20 + Yarn Berry)
FROM node:20-alpine AS builder
ARG APK_MIRROR=mirrors.tuna.tsinghua.edu.cn
ARG NPM_REGISTRY=https://registry.npmmirror.com
# 勿用 YARN_* 作 ARG/ENV 名：Yarn 会把其当作配置项（如 YARN_BIN → bin）
ARG HD_YARN_CJS=.yarn/releases/yarn-4.9.0.cjs
RUN sed -i "s/dl-cdn.alpinelinux.org/${APK_MIRROR}/g" /etc/apk/repositories \
    && apk add --no-cache python3 make g++ git sqlite-dev
WORKDIR /hedgedoc
COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn ./.yarn
# menmen 运行时用 MySQL/Postgres；sqlite3 在 package.json dependenciesMeta.built=false
# （勿加 --immutable：dependenciesMeta 会改 lockfile metadata）
RUN printf '\nnpmRegistryServer: "%s"\nhttpTimeout: 600000\n' "${NPM_REGISTRY}" >> .yarnrc.yml \
    && node ${HD_YARN_CJS} install
COPY . .
RUN node ${HD_YARN_CJS} build

FROM node:20-alpine
RUN apk add --no-cache tini wget \
    && addgroup -S hedgedoc && adduser -S -G hedgedoc hedgedoc
WORKDIR /hedgedoc
COPY --from=builder --chown=hedgedoc:hedgedoc /hedgedoc/app.js ./
COPY --from=builder --chown=hedgedoc:hedgedoc /hedgedoc/lib ./lib
COPY --from=builder --chown=hedgedoc:hedgedoc /hedgedoc/public ./public
COPY --from=builder --chown=hedgedoc:hedgedoc /hedgedoc/locales ./locales
COPY --from=builder --chown=hedgedoc:hedgedoc /hedgedoc/node_modules ./node_modules
COPY --from=builder --chown=hedgedoc:hedgedoc /hedgedoc/package.json /hedgedoc/yarn.lock ./
ENV NODE_ENV=production
USER hedgedoc
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -q --spider http://127.0.0.1:3000/status || exit 1
ENTRYPOINT ["tini", "--"]
CMD ["node", "app.js"]
