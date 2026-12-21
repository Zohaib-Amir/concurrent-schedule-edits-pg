FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json jest.config.js ./
COPY migrations ./migrations
COPY src ./src
COPY test ./test
CMD ["npm", "test"]
