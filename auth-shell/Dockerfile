FROM node:24-alpine
WORKDIR /app
COPY server.js /app/server.js
ENV AUTH_PORT=3080 AUTH_DATA_DIR=/auth-data
EXPOSE 3080
USER node
CMD ["node", "/app/server.js"]
