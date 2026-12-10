# One image for every Drippy role: `api` (default), `worker` or `migrate`.
FROM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @drippy/web build \
 && pnpm --filter @drippy/api deploy --prod --legacy /out

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    WEB_DIST=/app/web \
    STORAGE_DIR=/data/files
COPY --from=build /out ./
COPY --from=build /src/apps/web/dist ./web
# Attachments, when not stored in S3. Mount a volume here.
RUN mkdir -p /data/files && chown -R node:node /data
USER node
EXPOSE 3000
ENTRYPOINT ["node", "--import", "tsx", "src/main.ts"]
CMD ["api"]
