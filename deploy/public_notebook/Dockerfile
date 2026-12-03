FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir 'fastapi>=0.115,<1' 'uvicorn>=0.30,<1' 'requests>=2.32,<3' 'httpx>=0.28,<1' 'beautifulsoup4>=4.13,<5' 'pypdf>=6,<7' 'python-multipart>=0.0.20,<1'
COPY api/ api/
COPY deploy/public_notebook/app.py deploy/public_notebook/seed.py deploy/public_notebook/review.py deploy/public_notebook/
RUN chmod -R a+rX api deploy
USER 65534:65534
CMD ["uvicorn", "deploy.public_notebook.app:app", "--host", "0.0.0.0", "--port", "8000", "--no-proxy-headers"]
