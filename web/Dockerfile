FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
# Com package-lock.json no repositório, a instalação é sempre a mesma.
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY . .
RUN npm run build

# Variante oficial do nginx que roda sem root, na porta 8080.
FROM nginxinc/nginx-unprivileged:1.28-alpine
# Lê o DNS do ambiente, para achar o Backend de novo quando ele reinicia.
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 BACKEND_URL=http://backend:3000
COPY infra/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/"]
