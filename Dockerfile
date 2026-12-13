FROM python:3.12-slim

WORKDIR /app

ENV PYTHONPATH=/app/src
ENV DB_PATH=/app/data/processed/demo.duckdb
ENV HF_HOME=/app/hf_cache
ENV TOKENIZERS_PARALLELISM=false

# 1. Install CPU-only PyTorch so pip doesn't pull 2GB CUDA wheels
ENV TORCH_CPU_INDEX="https://download."
ENV TORCH_CPU_PATH="pytorch.org/whl/cpu"
RUN pip install --no-cache-dir torch --index-url "${TORCH_CPU_INDEX}${TORCH_CPU_PATH}"


# 2. Install remaining dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 3. Bake BAAI/bge-small-en-v1.5 into /app/hf_cache during image build
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-small-en-v1.5')"

# 4. Copy code, policies, and slim demo database
COPY src/ ./src/
COPY data/policies/ ./data/policies/
COPY data/processed/demo.duckdb ./data/processed/demo.duckdb

RUN mkdir -p /app/logs && chmod -R 777 /app/logs /app/data/processed /app/hf_cache

EXPOSE 10000

CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-10000}"]
