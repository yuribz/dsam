# syntax=docker/dockerfile:1

# 1) Angular build
FROM node:22 AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npx ng build
# output: /src/frontend/dist/frontend/browser

# 2) API publish
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api
WORKDIR /src
COPY backend/ backend/
RUN dotnet publish backend/Dsam.Api/Dsam.Api.csproj -c Release -o /out /p:UseAppHost=false

# 3) Runtime
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
RUN apt-get update \
    && apt-get install -y --no-install-recommends assimp-utils imagemagick sox libsox-fmt-all opus-tools \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=api /out ./
COPY --from=web /src/frontend/dist/frontend/browser ./wwwroot
RUN mkdir -p /data && chown -R "$APP_UID:$APP_UID" /data
ENV ASPNETCORE_URLS=http://+:8080 \
    Storage__DataPath=/data
EXPOSE 8080
VOLUME /data
USER $APP_UID
ENTRYPOINT ["dotnet", "Dsam.Api.dll"]
