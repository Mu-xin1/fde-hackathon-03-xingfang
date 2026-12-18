FROM python:3.12-slim
WORKDIR /app
COPY server.py generate_deliverables.py index.html ./
COPY core/ core/
COPY data/ data/
COPY static/ static/
ENV PORT=8765
EXPOSE 8765
USER 65534:65534
CMD ["python3", "-B", "-u", "server.py", "--host", "0.0.0.0"]
