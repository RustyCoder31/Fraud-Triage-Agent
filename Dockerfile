FROM python:3.12-slim

WORKDIR /app

# Install dependencies first for better layer caching
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download embedding model so container startup is fast
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-small-en-v1.5')"

# Copy source, policies, and slim demo database
COPY src/ ./src/
COPY data/policies/ ./data/policies/
COPY data/processed/demo.duckdb ./data/processed/demo.duckdb

# Create writable logs directory (HF Spaces runs as non-root user 1000)
RUN mkdir -p /app/logs && chmod -R 777 /app/logs /app/data/processed

ENV PYTHONPATH=/app/src
ENV DB_PATH=/app/data/processed/demo.duckdb
ENV HF_HOME=/tmp/hf_cache

EXPOSE 7860

CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "7860"]
