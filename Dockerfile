# DocCare Production Container Image (Google Cloud Run Ready)
# Serves both the Express REST API (/api/*) and the Frontend website from one HTTPS URL.

FROM node:20-alpine

WORKDIR /app

# 1. Install backend production dependencies first for better Docker layer caching
COPY backend/package*.json ./backend/
RUN cd backend && npm install --omit=dev

# 2. Copy shared database models, backend source, and frontend website
COPY database ./database
COPY backend ./backend
COPY frontend ./frontend

# Ensure temporary uploads directory exists inside container
RUN mkdir -p /app/backend/uploads

WORKDIR /app/backend

ENV NODE_ENV=production
# Google Cloud Run sets PORT=8080 automatically at runtime
ENV PORT=8080
# On Cloud Run (scale-to-zero), use Google Cloud Scheduler to hit POST /api/reminders/process-due
ENV ENABLE_CRON_SCHEDULER=false

EXPOSE 8080

CMD ["node", "server.js"]
