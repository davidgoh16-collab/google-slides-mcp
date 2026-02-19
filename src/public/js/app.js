// Frontend logic to handle presentation generation

const geminiService = {
  // Originally this might have called Gemini directly.
  // Now it calls our secure backend endpoint.
  generatePresentation: async (prompt) => {
    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to generate presentation');
      }

      return await response.json();
    } catch (error) {
      console.error('Error generating presentation:', error);
      throw error;
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  const generateBtn = document.getElementById('generateBtn');
  const promptInput = document.getElementById('prompt');
  const statusDiv = document.getElementById('status');
  const resultDiv = document.getElementById('result');

  generateBtn.addEventListener('click', async () => {
    const prompt = promptInput.value.trim();
    if (!prompt) {
      statusDiv.textContent = 'Please enter a prompt.';
      statusDiv.className = 'error';
      return;
    }

    generateBtn.disabled = true;
    statusDiv.textContent = 'Generating presentation... This may take a minute.';
    statusDiv.className = '';
    resultDiv.innerHTML = '';

    try {
      const data = await geminiService.generatePresentation(prompt);

      statusDiv.textContent = 'Presentation created successfully!';
      resultDiv.innerHTML = `
        <a href="${data.url}" target="_blank" class="presentation-link">
          Open Presentation
        </a>
      `;
    } catch (error) {
      statusDiv.textContent = `Error: ${error.message}`;
      statusDiv.className = 'error';
    } finally {
      generateBtn.disabled = false;
    }
  });
});
