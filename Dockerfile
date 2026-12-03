FROM node:24-alpine

WORKDIR /app

# 国内服务器构建时可传 --build-arg NPM_REGISTRY=https://registry.npmmirror.com
ARG NPM_REGISTRY=https://registry.npmjs.org
COPY package*.json ./
RUN npm ci --omit=dev --registry="$NPM_REGISTRY"

COPY . .

ENV NODE_ENV=production
ENV HOST=0.0.0.0
EXPOSE 3000

CMD ["npm", "run", "start"]
