// Synthetic catalog in the shape of RouterPlus `models.json`. IDs and prices are fake.
export const rawCatalog = {
  gateway: "https://gateway.example.test/v1",
  models: [
    {
      id: "lab/big-model",
      display_name: "Big Model",
      output_modalities: ["text"],
      context_length: 200000,
      max_output_tokens: 32000,
      pricing_usd_per_million: { prompt: "3", cached_prompt: "0.3", completion: "15" },
      providers: [
        {
          id: "p1-chat",
          name: "P1",
          prompt_logging: "none",
          pricing_usd_per_million: { prompt: "3", completion: "15" },
        },
      ],
      lab: { id: "lab", name: "Lab" },
    },
    {
      id: "lab/small-model",
      display_name: "Small Model",
      output_modalities: ["text"],
      context_length: 128000,
      max_output_tokens: 8000,
      pricing_usd_per_million: { prompt: "0.3", completion: "1.2" },
      providers: [
        {
          id: "p1-chat",
          name: "P1",
          prompt_logging: "none",
          pricing_usd_per_million: { prompt: "0.3", completion: "1.2" },
        },
        {
          id: "p2-chat",
          name: "P2",
          prompt_logging: "retained",
          pricing_usd_per_million: { prompt: "0.09", completion: "0.3" },
        },
      ],
    },
    {
      id: "lab/no-price",
      display_name: "No Price",
      output_modalities: ["text"],
      context_length: null,
      max_output_tokens: null,
      providers: [],
    },
    {
      id: "lab/image-model",
      display_name: "Image",
      output_modalities: ["image"],
      context_length: 1000,
      max_output_tokens: 1000,
      providers: [],
    },
  ],
};
