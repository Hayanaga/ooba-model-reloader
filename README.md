# Ooba Model ReLoader for SillyTavern

I made this extension because I was tired of opening the Ooba's UI just to switch the loaded model, which I do when I'm running some tests or comparisons for local LLM.

# What it can do?

- Lists whatever model you have installed in your Ooba backend, as long as it appears in Ooba's model list.
- Automatically shows the current loaded model.
- Auto-Refreshes ST window when the model finishes loading (ST does not update active model information unless you refresh/F5 the UI).
- Can be opened via Extensions Menu button or slash command: `/obloader`

The extension assumes you're ussing the default OpenAI Comptable API URL and port which is: http://localhost:5000


# Disclaimer:

Some debugging options remain hidden in the code, pay no attention to them... I was not originally planing to release this extension but well, I did.

# Setup

Open your ST Install Extension menu and paste this link "https://github.com/Hayanaga/ooba-model-reloader" then hit install.

# Compatibility

Ooba Version 4.1.1 introduced an annoying (and personally, unnecesary) change to the API "Make the /v1/models endpoint show only the currently loaded model." this breaks the extension ability to detect avalable models, use Ooba V4.0 or 4.1 instead unless you really need more recent versions functionality if you want to keep using this extension, I will try to fix this when I have time.
