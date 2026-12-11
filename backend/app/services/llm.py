import time
from typing import List, Optional
from google import genai
from google.genai import types
from google.genai.errors import APIError

from app.config import settings


FALLBACK_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"]


class GeminiClient:
    """Wrapper around Google GenAI SDK for embeddings and structured generation."""

    def __init__(self, api_key: Optional[str] = None, model: Optional[str] = None):
        resolved_key = (api_key or settings.gemini_api_key or "").strip()
        if not resolved_key:
            raise ValueError("GEMINI_API_KEY is not configured. Set it in backend/.env or pass X-Gemini-Api-Key.")
        self.client = genai.Client(
            api_key=resolved_key,
            http_options=types.HttpOptions(timeout=30_000),
        )
        self.model = model or settings.gemini_model
        self.embedding_model = settings.gemini_embedding_model

    def embed_texts(self, texts: List[str], batch_size: int = 50) -> List[List[float]]:
        if not texts:
            return []
        vectors: List[List[float]] = []
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            response = self.client.models.embed_content(
                model=self.embedding_model,
                contents=batch,
            )
            for emb in response.embeddings:
                vectors.append(list(emb.values))
        return vectors

    def _generate_with_fallback(
        self,
        prompt: str,
        config: types.GenerateContentConfig,
    ) -> str:
        candidates = [self.model] + [m for m in FALLBACK_MODELS if m != self.model]
        last_exc: Optional[Exception] = None
        for idx, model_name in enumerate(candidates):
            for attempt in range(2):
                try:
                    response = self.client.models.generate_content(
                        model=model_name,
                        contents=prompt,
                        config=config,
                    )
                    return (response.text or "").strip()
                except APIError as exc:
                    last_exc = exc
                    if exc.code in (429, 503, 504):
                        if attempt == 0:
                            time.sleep(1.0)
                            continue
                        break
                    raise
                except Exception as exc:
                    last_exc = exc
                    break
            if idx == len(candidates) - 1 and last_exc:
                raise last_exc
        raise last_exc or RuntimeError("Generation failed")

    def generate_text(self, prompt: str, temperature: float = 0.2) -> str:
        return self._generate_with_fallback(
            prompt=prompt,
            config=types.GenerateContentConfig(temperature=temperature),
        )

    def generate_json(self, prompt: str, temperature: float = 0.1) -> str:
        return self._generate_with_fallback(
            prompt=prompt,
            config=types.GenerateContentConfig(
                temperature=temperature,
                response_mime_type="application/json",
            ),
        )
