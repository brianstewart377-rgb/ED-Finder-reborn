# syntax=docker/dockerfile:1
FROM ghcr.io/brianstewart377-rgb/ed-finder/mirror/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build

ARG BUILD_SHA
WORKDIR /workspace/apps/web

# Cypress is a development dependency for the protected browser lane, but its
# downloaded browser binary is not part of the static release image. Keep the
# frozen install deterministic without fetching that unrelated binary.
ENV CYPRESS_INSTALL_BINARY=0

RUN case "$BUILD_SHA" in \
      *[!0-9a-f]*|'') exit 64 ;; \
    esac && [ "${#BUILD_SHA}" -eq 40 ]

RUN corepack enable && corepack prepare pnpm@11.25.0 --activate
COPY apps/web/package.json apps/web/pnpm-lock.yaml apps/web/pnpm-workspace.yaml ./
# The changes we make to a package (patches/README.md), which the install applies.
COPY apps/web/patches/ ./patches/
# The frozen graph contains a file: dependency on api-client, so its complete
# package must exist at the repository-relative path while pnpm installs it.
# shared:build also compiles both packages, in api-client -> planner-core order.
COPY packages/api-client/ /workspace/packages/api-client/
COPY packages/planner-core/ /workspace/packages/planner-core/
RUN pnpm install --frozen-lockfile
COPY apps/web/ ./
RUN pnpm run shared:build
RUN VITE_BUILD_SHA="$BUILD_SHA" pnpm build
# Bind the HTML itself to the image source, including the SPA fallback.
RUN BUILD_SHA="$BUILD_SHA" node -e 'const fs=require("node:fs"); for (const file of fs.readdirSync("build",{recursive:true}).filter((name) => name.endsWith(".html")).map((name) => "build/"+name)) { const html=fs.readFileSync(file,"utf8"); if (!html.includes("</head>") || html.includes("edfinder-build-sha")) process.exit(64); fs.writeFileSync(file,html.replace("</head>",`<meta name="edfinder-build-sha" content="${process.env.BUILD_SHA}"></head>`)); }'

# nginx's own stable line, straight from Docker Hub, by its fingerprint. This is
# the one program strangers reach: when https://nginx.org/en/security_advisories.html
# names a newer 1.30.x as "not vulnerable", change this line.
FROM docker.io/library/nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS runtime

ARG BUILD_SHA
RUN case "$BUILD_SHA" in \
      *[!0-9a-f]*|'') exit 64 ;; \
    esac && [ "${#BUILD_SHA}" -eq 40 ]

COPY apps/web/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY apps/web/nginx/proxy_params /etc/nginx/proxy_params
COPY --from=build /workspace/apps/web/build/ /usr/share/nginx/html/

# Only substitute the reviewed settings. nginx variables such as $host,
# $uri and $request_id must survive template rendering unchanged. Where the
# visitor's address comes from: see nginx/default.conf.template.
ENV NGINX_ENVSUBST_FILTER="^EDFINDER_(API_UPSTREAM|CLIENT_ADDRESS_FROM)$" \
    EDFINDER_CLIENT_ADDRESS_FROM="x_real_ip" \
    BUILD_SHA="$BUILD_SHA"
LABEL org.opencontainers.image.revision="$BUILD_SHA"

EXPOSE 8080
