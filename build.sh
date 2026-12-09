#!/usr/bin/env bash
set -o errexit

# Build React frontend so Flask serves it from the same origin
cd frontend
npm ci
npm run build
cd ..

# Install Python backend dependencies and run database migrations
cd backend
pip install -r requirements.txt
flask --app run:app db upgrade
cd ..
