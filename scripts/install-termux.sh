#!/data/data/com.termux/files/usr/bin/bash
# Installation / mise à jour de Card Scan dans Termux.
#   bash ~/cardscan/scripts/install-termux.sh
set -e
pkg install -y python git >/dev/null 2>&1 || true
DIR="$HOME/cardscan"
# Raccourci pour le widget Termux:Widget (lance le serveur puis ouvre Chrome)
mkdir -p "$HOME/.shortcuts/tasks"
cat > "$HOME/.shortcuts/tasks/Card-Scan" <<EOS
#!/data/data/com.termux/files/usr/bin/bash
pgrep -f "cardscan/server.py" >/dev/null || (cd "$DIR" && nohup python server.py >/dev/null 2>&1 &)
sleep 1
termux-open-url http://localhost:8000
EOS
chmod +x "$HOME/.shortcuts/tasks/Card-Scan"
# Alias pratiques
grep -q "alias cardscan=" "$HOME/.bashrc" 2>/dev/null || cat >> "$HOME/.bashrc" <<'EOS'
alias cardscan='pkill -f "psa_scanner|cardscan/server.py"; cd ~/cardscan && python server.py'
alias cardscan-maj='pkill -f "psa_scanner|cardscan/server.py"; cd ~/cardscan && git pull && python server.py'
EOS
echo "✅ Installé. Tape 'source ~/.bashrc' une fois, puis :"
echo "   cardscan      → lance l'app"
echo "   cardscan-maj  → met à jour puis lance l'app"
echo "Widget : ajoute Termux:Widget et choisis 'Card-Scan'."
