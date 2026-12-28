# Saathi app test
# Checks if Windows shares the messages of the chat that is open on the screen.
# It only reads. It never clicks, types or sends, takes no pictures and uses no internet.
# It shows only your test messages. All other text is replaced by [hidden].

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows;
using System.Windows.Automation;

public class SaathiHit
{
    public string Marker;
    public string Side;
    public List<string> Around = new List<string>();
}

public class SaathiRead
{
    public int Count;
    public long Ms;
    public int Documents;
    public int Texts;
    public int Own;
    public string Error = "";
    public List<SaathiHit> Hits = new List<SaathiHit>();
}

public static class SaathiReader
{
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);

    // WhatsApp draws the chat in a second window of its own, above the frame.
    public static long Inside(long window)
    {
        if (!ProcessName(window).StartsWith("WhatsApp")) return window;
        long found = window;
        EnumWindows(delegate(IntPtr h, IntPtr l)
        {
            StringBuilder kind = new StringBuilder(128);
            StringBuilder title = new StringBuilder(200);
            GetClassName(h, kind, 128);
            GetWindowText(h, title, 200);
            if (kind.ToString() == "Chrome_WidgetWin_1" && IsWindowVisible(h) && Regex.IsMatch(title.ToString().Trim(), "^(\\(\\d+\\)\\s*)?WhatsApp$")
                && ProcessName(h.ToInt64()).StartsWith("msedgewebview", StringComparison.OrdinalIgnoreCase)) { found = h.ToInt64(); return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static long Front() { return GetForegroundWindow().ToInt64(); }

    public static string ProcessName(long window)
    {
        uint pid;
        GetWindowThreadProcessId(new IntPtr(window), out pid);
        try { return Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { return "unknown"; }
    }

    // Browsers build the shared text only after a program asks for it, as a screen reader does.
    static void Wake(IntPtr window)
    {
        EnumChildWindows(window, delegate(IntPtr h, IntPtr l)
        {
            StringBuilder name = new StringBuilder(128);
            GetClassName(h, name, 128);
            if (name.ToString().StartsWith("Chrome_RenderWidgetHostHWND"))
            {
                IntPtr r;
                SendMessageTimeout(h, 0x3D, IntPtr.Zero, new IntPtr(-4), 2, 500, out r);
                SendMessageTimeout(h, 0x3D, IntPtr.Zero, new IntPtr(-25), 2, 500, out r);
            }
            return true;
        }, IntPtr.Zero);
    }

    static readonly Regex Known = new Regex("^(you|me|sent|send|delivered|read|seen|message|messages|from|by|at|am|pm|today|yesterday|now|saathi|test|out|in|new|[0-9]{1,2}([:.][0-9]{2})?)$", RegexOptions.IgnoreCase);

    // Keeps only harmless words that can show who sent a message.
    public static string Mask(string text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        StringBuilder kept = new StringBuilder();
        int hidden = 0;
        foreach (string w in Regex.Split(text.Length > 400 ? text.Substring(0, 400) : text, "[\\s,;!?\"()]+"))
        {
            if (w.Length == 0) continue;
            if (Known.IsMatch(w.TrimEnd(':', '.')))
            {
                if (hidden > 0) { kept.Append("[hidden] "); hidden = 0; }
                kept.Append(w).Append(' ');
            }
            else hidden++;
        }
        if (hidden > 0) kept.Append("[hidden]");
        return kept.ToString().Trim();
    }

    static string Kind(AutomationElement e)
    {
        return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "");
    }

    static void ReadNow(IntPtr window, string[] markers, SaathiRead result)
    {
        Wake(window);
        AutomationElement root = AutomationElement.FromHandle(window);
        AutomationElementCollection docs = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        result.Documents = docs.Count;
        // The page on the screen is the largest one that is visible.
        AutomationElement page = root;
        double best = 0;
        foreach (AutomationElement d in docs)
        {
            try
            {
                Rect r = d.Current.BoundingRectangle;
                if (d.Current.IsOffscreen || r.IsEmpty) continue;
                double area = r.Width * r.Height;
                if (area > best) { best = area; page = d; }
            }
            catch (ElementNotAvailableException) { }
        }
        CacheRequest cache = new CacheRequest();
        cache.Add(AutomationElement.NameProperty);
        cache.Add(AutomationElement.BoundingRectangleProperty);
        cache.TreeFilter = Automation.RawViewCondition;
        AutomationElementCollection all;
        using (cache.Activate())
        {
            all = page.FindAll(TreeScope.Descendants, Condition.TrueCondition);
        }
        result.Count = all.Count;
        Rect whole = page.Current.BoundingRectangle;
        foreach (AutomationElement e in all)
        {
            string n = e.Cached.Name;
            if (string.IsNullOrEmpty(n)) continue;
            result.Texts++;
            if (n.IndexOf("saathi", StringComparison.OrdinalIgnoreCase) >= 0) result.Own++;
        }
        foreach (string marker in markers)
        {
            // The last and smallest match is the message itself, not the list around it or the chat preview.
            AutomationElement found = null;
            int shortest = int.MaxValue;
            foreach (AutomationElement e in all)
            {
                string name = e.Cached.Name;
                if (string.IsNullOrEmpty(name) || name.IndexOf(marker, StringComparison.OrdinalIgnoreCase) < 0) continue;
                Rect r = e.Cached.BoundingRectangle;
                if (r.IsEmpty || r.X < whole.X + whole.Width * 0.3) continue;
                if (name.Length <= shortest) { shortest = name.Length; found = e; }
            }
            if (found == null) continue;
            SaathiHit hit = new SaathiHit();
            hit.Marker = marker;
            Rect box = found.Cached.BoundingRectangle;
            hit.Side = ((int)Math.Round(100 * (box.X + box.Width / 2 - whole.X) / Math.Max(1, whole.Width))).ToString() + "% from the left";
            TreeWalker walker = TreeWalker.RawViewWalker;
            AutomationElement up = found;
            for (int i = 0; i < 9 && up != null; i++)
            {
                try
                {
                    hit.Around.Add(i.ToString() + " " + Kind(up) + " \"" + Mask(up.Current.Name) + "\"");
                    AutomationElement side = walker.GetPreviousSibling(up);
                    for (int k = 0; k < 2 && side != null; k++)
                    {
                        string n = Mask(side.Current.Name);
                        if (n.Length > 0) hit.Around.Add("    before: " + Kind(side) + " \"" + n + "\"");
                        side = walker.GetPreviousSibling(side);
                    }
                    if (Automation.Compare(up, page)) break;
                    up = walker.GetParent(up);
                }
                catch (ElementNotAvailableException) { break; }
            }
            result.Hits.Add(hit);
        }
    }

    // Runs apart from the main program, so an app that hangs cannot stop the test.
    public static SaathiRead Read(long window, string[] markers, int seconds)
    {
        SaathiRead result = new SaathiRead();
        Stopwatch time = Stopwatch.StartNew();
        Thread t = new Thread(delegate()
        {
            try { ReadNow(new IntPtr(window), markers, result); }
            catch (Exception e) { result.Error = e.GetType().Name; }
        });
        t.SetApartmentState(ApartmentState.MTA);
        t.IsBackground = true;
        t.Start();
        if (!t.Join(seconds * 1000))
        {
            SaathiRead late = new SaathiRead();
            late.Error = "took longer than " + seconds + " seconds";
            late.Ms = time.ElapsedMilliseconds;
            return late;
        }
        result.Ms = time.ElapsedMilliseconds;
        return result;
    }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase

$out = 'saathi test out'
$in = 'saathi test in'
$new = "saathi live $(Get-Random -Minimum 1000 -Maximum 9999)"
$report = New-Object System.Collections.Generic.List[string]
function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color; $report.Add($text) }

Write-Host ''
Write-Host 'SAATHI APP TEST' -ForegroundColor Yellow
Write-Host 'Before you start, open a chat with your second account in each app and send these messages:'
Write-Host "  From you:                 $out"
Write-Host "  From the second account:  $in   (skip this one if you cannot)"
Write-Host 'Keep that chat open on the screen, in its own window or in the front tab.'
Write-Host ''

foreach ($app in 'WhatsApp', 'Instagram', 'Discord', 'LinkedIn') {
    $new = "saathi live $(Get-Random -Minimum 1000 -Maximum 9999)"
    $answer = Read-Host "Press Enter to test $app, or type s and Enter to skip it"
    if ($answer -eq 's') { continue }
    Write-Host "1. Now click on the $app chat, and leave it in front."
    Write-Host "2. When you hear ONE beep, send this message there:  $new"
    Write-Host '3. When you hear THREE beeps, come back here.'
    $me = [SaathiReader]::Front()
    $window = $me
    for ($i = 0; $i -lt 60 -and $window -eq $me; $i++) { Start-Sleep -Milliseconds 500; $window = [SaathiReader]::Front() }
    if ($window -eq $me) { Say "$app : no other window was opened" 'Red'; continue }
    Start-Sleep -Seconds 2
    $window = [SaathiReader]::Front()
    $outer = $window
    $window = [SaathiReader]::Inside($outer)
    Say ''
    Say "=== $app ($([SaathiReader]::ProcessName($outer)), inner window: $($window -ne $outer)) ===" 'Yellow'

    $read = $null
    for ($try = 1; $try -le 4; $try++) {
        $read = [SaathiReader]::Read($window, @($out, $in), 15)
        if ($read.Hits.Count -gt 0) { break }
        Start-Sleep -Milliseconds 1500
    }
    Say "Read $($read.Count) parts in $($read.Ms) ms, try $try, pages $($read.Documents), texts $($read.Texts), with the word saathi $($read.Own) $($read.Error)"
    foreach ($marker in $out, $in) {
        $hit = $read.Hits | Where-Object { $_.Marker -eq $marker } | Select-Object -First 1
        if ($hit) {
            Say "FOUND `"$marker`", $($hit.Side)" 'Green'
            foreach ($line in $hit.Around) { Say "   $line" }
        }
        else { Say "NOT FOUND `"$marker`"" 'Red' }
    }

    [Console]::Beep(900, 400)
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $seen = $null
    $slowest = 0
    while ($clock.Elapsed.TotalSeconds -lt 30 -and -not $seen) {
        $live = [SaathiReader]::Read($window, @($new), 10)
        if ($live.Ms -gt $slowest) { $slowest = $live.Ms }
        if ($live.Hits.Count -gt 0) { $seen = $live.Hits[0] } else { Start-Sleep -Milliseconds 700 }
    }
    if ($seen) { Say "LIVE: saw the new message $([int]$clock.Elapsed.TotalSeconds) seconds after the beep, $($seen.Side), slowest read $slowest ms" 'Green'; foreach ($line in $seen.Around) { Say "   $line" } }
    else { Say "LIVE: did not see the new message, slowest read $slowest ms" 'Red' }
    1..3 | ForEach-Object { [Console]::Beep(1200, 150); Start-Sleep -Milliseconds 80 }
    Write-Host ''
}

$file = Join-Path $HOME 'Downloads\saathi-app-test-result.txt'
$report | Set-Content -Path $file -Encoding UTF8
Write-Host "Finished. The result is saved in $file" -ForegroundColor Yellow
Write-Host 'It has only your test messages. Everything else says [hidden].'
