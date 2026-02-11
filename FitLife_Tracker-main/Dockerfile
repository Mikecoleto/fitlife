
FROM node:18-alpine
WORKDIR /app
# deps backend
COPY backend/package.json ./
RUN npm install --omit=dev
# copy server + web
COPY backend/server.js ./server.js
COPY web /app/web
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["node","server.js"]
