FROM node:25-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --production
COPY . .
EXPOSE 5001
CMD ["node", "server.js"]
