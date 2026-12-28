# Saathi chat check. It runs the reader of feature/app-chats once per app and shows where it stops.
# It only reads. It never clicks, types or sends, uses no internet, and prints no text of your chats.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

public static class SaathiReader
{
    // Foreground, WebView2 lookup and WM_GETOBJECT from code/app-test:app-test.ps1.
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)]
    struct Bounds { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Bounds rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int index, StringBuilder name, int bytes, out int needed);

    // Fail closed on the lock screen, a secure desktop, or an unreadable session.
    static bool InFront(IntPtr window)
    {
        if (window == IntPtr.Zero || GetForegroundWindow() != window || !IsWindowVisible(window) || IsIconic(window)) return false;
        IntPtr desktop = OpenInputDesktop(0, false, 1); // DESKTOP_READOBJECTS
        if (desktop == IntPtr.Zero) return false;
        try {
            int n;
            var name = new StringBuilder(64);
            return GetUserObjectInformation(desktop, 2, name, 128, out n) && name.ToString() == "Default";
        } finally { CloseDesktop(desktop); }
    }

    static string Kind(IntPtr h)
    {
        var value = new StringBuilder(128);
        GetClassName(h, value, 128);
        return value.ToString();
    }

    static string ProcessName(IntPtr h)
    {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        try { using (var process = Process.GetProcessById((int)pid)) return process.ProcessName.ToLowerInvariant(); }
        catch { return ""; }
    }

    // Only the one visible WhatsApp WebView inside the bounds of the foreground host.
    static IntPtr Inside(IntPtr host)
    {
        Bounds frame;
        if (!GetWindowRect(host, out frame)) return IntPtr.Zero;
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr h, IntPtr l) {
            Bounds rect;
            if (!IsWindowVisible(h) || IsIconic(h) || Kind(h) != "Chrome_WidgetWin_1" ||
                !GetWindowRect(h, out rect) || rect.Left < frame.Left - 12 || rect.Right > frame.Right + 12 ||
                rect.Top < frame.Top - 12 || rect.Bottom > frame.Bottom + 12 ||
                ProcessName(h) != "msedgewebview2") return true;
            var title = new StringBuilder(128);
            GetWindowText(h, title, 128);
            if (!Regex.IsMatch(title.ToString().Trim(), @"^(\(\d+\)\s*)?WhatsApp$")) return true;
            if (found != IntPtr.Zero) { found = IntPtr.Zero; return false; }
            found = h;
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static void Wake(IntPtr window)
    {
        EnumChildWindows(window, delegate(IntPtr h, IntPtr l) {
            if (IsWindowVisible(h) && Kind(h).StartsWith("Chrome_RenderWidgetHostHWND")) {
                IntPtr result;
                SendMessageTimeout(h, 0x3D, IntPtr.Zero, new IntPtr(-4), 2, 300, out result);
                SendMessageTimeout(h, 0x3D, IntPtr.Zero, new IntPtr(-25), 2, 300, out result);
            }
            return true;
        }, IntPtr.Zero);
    }

    // No names, tab labels, omnibox text or form contents. Only a visible, top-level
    // document is eligible. Skip embedded frames and ambiguous split views.
    static AutomationElement Page(IntPtr window)
    {
        var root = AutomationElement.FromHandle(window);
        var docs = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        AutomationElement page = null;
        foreach (AutomationElement d in docs) {
            Rect area = d.Current.BoundingRectangle;
            if (d.Current.IsOffscreen || area.IsEmpty || area.Width <= 0 || area.Height <= 0) continue;
            var parent = TreeWalker.RawViewWalker.GetParent(d);
            while (parent != null && !Automation.Compare(parent, root) && parent.Current.ControlType != ControlType.Document)
                parent = TreeWalker.RawViewWalker.GetParent(parent);
            if (parent == null || !Automation.Compare(parent, root)) continue;
            if (page != null) return null;
            page = d;
        }
        return page;
    }

    // Chromium exposes the committed address as the document's value. Never fall
    // back to page text, a title, an address being typed or a substring match.
    static string Direct(AutomationElement page)
    {
        var address = page.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string;
        if (String.IsNullOrEmpty(address)) return null;
        var match = Regex.Match(address, @"\Ahttps://(?:www\.)?instagram\.com/direct/t/([A-Za-z0-9_-]{1,160})/?(?:[?#].*)?\z");
        return match.Success ? "https://www.instagram.com/direct/t/" + match.Groups[1].Value + "/" : null;
    }

    static AutomationElement Structure(AutomationElement page)
    {
        // Cache only structure. Bulk-caching Name or Value would also read the composer.
        var request = new CacheRequest { TreeScope = TreeScope.Subtree, TreeFilter = Automation.RawViewCondition };
        request.Add(AutomationElement.ControlTypeProperty);
        request.Add(AutomationElement.BoundingRectangleProperty);
        request.Add(AutomationElement.IsOffscreenProperty);
        request.Add(AutomationElement.IsPasswordProperty);
        request.Add(AutomationElement.IsValuePatternAvailableProperty);
        request.Add(ValuePattern.IsReadOnlyProperty);
        request.Add(AutomationElement.IsScrollPatternAvailableProperty);
        request.Add(ScrollPattern.VerticalScrollPercentProperty);
        return page.GetUpdatedCache(request);
    }

    static bool Excluded(AutomationElement e)
    {
        var kind = e.Cached.ControlType;
        return kind == ControlType.Edit || kind == ControlType.ComboBox || kind == ControlType.Document ||
            kind == ControlType.ToolBar || e.Cached.IsPassword ||
            ((bool)e.GetCachedPropertyValue(AutomationElement.IsValuePatternAvailableProperty) &&
             !Object.Equals(e.GetCachedPropertyValue(ValuePattern.IsReadOnlyProperty, true), true));
    }

    static string Id(AutomationElement e) { return String.Join(".", e.GetRuntimeId()); }

    // A row containing even one editor (including an inline edit) is ineligible.
    // Collect references first. Do not ask for any names until validation is complete.
    static bool Parts(AutomationElement node, List<AutomationElement> parts, int depth)
    {
        if (depth > 48 || Excluded(node)) return false;
        var type = node.Cached.ControlType;
        if (type == ControlType.Button || type == ControlType.Hyperlink || type == ControlType.Menu) return true;
        if (type == ControlType.Text || type == ControlType.Group) parts.Add(node);
        foreach (AutomationElement child in node.CachedChildren)
            if (!Parts(child, parts, depth + 1)) return false;
        return true;
    }

    class Row
    {
        public AutomationElement Element;
        public string Role;
        public List<AutomationElement> Parts = new List<AutomationElement>();
    }

    class View
    {
        public Rect Page;
        public bool WhatsApp;
        public AutomationElement List;
        public List<Row> Rows = new List<Row>();
        public bool End = true;
        public bool Ambiguous;

        public void Find(AutomationElement node, AutomationElement list, bool end, int depth)
        {
            if (depth > 64 || Ambiguous || Excluded(node)) return;
            var kind = node.Cached.ControlType;
            Rect box = node.Cached.BoundingRectangle;
            if ((bool)node.GetCachedPropertyValue(AutomationElement.IsScrollPatternAvailableProperty)) {
                object percent = node.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty, true);
                if (percent is double && (double)percent >= 0 && (double)percent < 99.9) end = false;
            }
            if (kind == ControlType.List || kind == ControlType.DataGrid || kind == ControlType.Table) {
                // Exclude conversation pickers and navigation lists on the left.
                if (box.IsEmpty || box.Right < Page.Left + Page.Width * .70 || !box.IntersectsWith(Page)) return;
                list = node;
            }
            if (list != null && (kind == ControlType.DataItem || (!WhatsApp && kind == ControlType.ListItem))) {
                var viewport = Rect.Intersect(list.Cached.BoundingRectangle, Page);
                if (box.IsEmpty || box.Right < Page.Left + Page.Width * .30) return;
                if (box.Top >= viewport.Bottom) { End = false; return; }
                if (node.Cached.IsOffscreen || !box.IntersectsWith(viewport)) return;
                var row = new Row { Element = node, Role = kind == ControlType.DataItem ? "DataItem" : "ListItem" };
                if (!SaathiReader.Parts(node, row.Parts, 0) || row.Parts.Count == 0) return;
                if (List != null && List != list) { Ambiguous = true; return; }
                List = list;
                End &= end;
                Rows.Add(row);
                return; // A nested grid cell is part of this same row.
            }
            foreach (AutomationElement child in node.CachedChildren) Find(child, list, end, depth + 1);
        }
    }

    static bool Current(IntPtr front, IntPtr window, AutomationElement page, string address)
    {
        return InFront(front) && IsWindowVisible(window) && !page.Current.IsOffscreen &&
            (address.Length == 0 || Direct(page) == address);
    }

    static string Read(IntPtr front, IntPtr window, bool wa)
    {
        if (window == IntPtr.Zero || !InFront(front)) return "null";
        Wake(window);
        var page = Page(window);
        if (page == null || !InFront(front)) return "null";
        string address = wa ? "" : Direct(page);
        if (address == null) return "null";
        var tree = Structure(page);
        var view = new View { Page = tree.Cached.BoundingRectangle, WhatsApp = wa };
        foreach (AutomationElement node in tree.CachedChildren) view.Find(node, null, true, 0);
        if (view.List == null || view.Ambiguous || !view.End || view.Page.Width <= 0) return "null";
        var rows = new List<object>();
        var viewport = Rect.Intersect(view.List.Cached.BoundingRectangle, view.Page);
        for (int i = Math.Max(0, view.Rows.Count - 60); i < view.Rows.Count; i++) {
            var row = view.Rows[i];
            var parts = new List<object>();
            foreach (var part in row.Parts) {
                bool group = part.Cached.ControlType == ControlType.Group;
                var rect = part.Cached.BoundingRectangle;
                if (!group && (rect.IsEmpty || part.Cached.IsOffscreen || !rect.IntersectsWith(viewport))) continue;
                double center = (rect.Left + rect.Width / 2 - view.Page.Left) / view.Page.Width;
                if (!group && (center < .30 || center > 1 || Double.IsNaN(center))) continue;
                // The only text lookup. Restrict it to the validated row in the same foreground view.
                if (!Current(front, window, page, address)) return "null";
                var name = (part.Current.Name ?? "").Trim().Trim('\u200e', '\u200f');
                if (name.Length == 0 || name.Length > 1500) continue;
                if (group && !Regex.IsMatch(name, @"^(?:You sent:?|[\p{L}][\p{L}\p{M} .'-]{0,78}:)$", RegexOptions.IgnoreCase)) continue;
                parts.Add(new { role = group ? "Group" : "Text", text = name, center = group ? 0 : center });
            }
            if (parts.Count > 0 && parts.Count <= 32)
                rows.Add(new { id = Id(row.Element), role = row.Role, editable = false, parts });
        }
        if (!Current(front, window, page, address)) return "null";
        return new JavaScriptSerializer().Serialize(new {
            app = wa ? "whatsapp" : "instagram", address, thread = Id(page) + ":" + Id(view.List), atEnd = view.End, rows
        });
    }

    public static string Poll(string command)
    {
        bool whatsapp = command == "whatsapp" || command == "both";
        bool instagram = command == "instagram" || command == "both";
        if (!whatsapp && !instagram) return "null";
        IntPtr front = GetForegroundWindow();
        if (!InFront(front)) return "null";
        string process = ProcessName(front);
        bool wa = whatsapp && (process == "whatsapp.root" || process == "whatsapp");
        if (!wa && !(instagram && process == "chrome" && Kind(front) == "Chrome_WidgetWin_1")) return "null";
        try { return Read(front, wa ? Inside(front) : front, wa); }
        catch (ElementNotAvailableException) { return "null"; } // Tab, chat or window changed.
        catch { return wa ? "\"whatsapp\"" : "\"instagram\""; }
    }

    static string Type(AutomationElement e) { return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", ""); }
    static int Percent(double value, double from, double size) { return size <= 0 ? -1 : (int)Math.Round(100 * (value - from) / size); }

    // Prints the kinds of the parts around a message. Never prints any text of a chat.
    public static string Check(string command)
    {
        var o = new StringBuilder();
        bool wa = command == "whatsapp";
        IntPtr front = GetForegroundWindow();
        IntPtr window = wa ? Inside(front) : front;
        o.AppendLine("front " + ProcessName(front) + ", in front " + InFront(front) + ", chat window " + (window != IntPtr.Zero));
        if (window == IntPtr.Zero) return o.ToString();
        Wake(window);
        var page = Page(window);
        o.AppendLine("page " + (page != null) + (page != null && !wa ? ", Instagram chat address " + (Direct(page) != null) : ""));
        if (page == null) return o.ToString();
        if (!wa && Direct(page) == null) return o.ToString();
        Rect whole = page.Current.BoundingRectangle;
        var lists = page.FindAll(TreeScope.Descendants, new OrCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.List),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.DataGrid),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Table)));
        foreach (AutomationElement e in lists) {
            Rect r = e.Current.BoundingRectangle;
            o.AppendLine("list " + Type(e) + " from " + Percent(r.Left, whole.Left, whole.Width) + "% to " + Percent(r.Right, whole.Left, whole.Width) + "%");
        }
        // Looks only for the test message, by its exact words.
        var found = page.FindAll(TreeScope.Descendants, new AndCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text),
            new PropertyCondition(AutomationElement.NameProperty, "saathi test out")));
        o.AppendLine("test message found " + found.Count + " times");
        foreach (AutomationElement text in found) {
            Rect t = text.Current.BoundingRectangle;
            if (t.IsEmpty || Percent(t.Left, whole.Left, whole.Width) < 30) { o.AppendLine("- one on the left, skipped"); continue; }
            o.Append("- ");
            var e = text;
            for (int i = 0; i < 80 && e != null; i++) {
                Rect r = e.Current.BoundingRectangle;
                bool scroll = (bool)e.GetCurrentPropertyValue(AutomationElement.IsScrollPatternAvailableProperty);
                object at = scroll ? e.GetCurrentPropertyValue(ScrollPattern.VerticalScrollPercentProperty) : null;
                o.Append(i + ":" + Type(e) + "(" + Percent(r.Left, whole.Left, whole.Width) + "-" + Percent(r.Right, whole.Left, whole.Width) + (scroll ? ",scroll " + at : "") + ") ");
                if (Automation.Compare(e, page)) break;
                e = TreeWalker.RawViewWalker.GetParent(e);
            }
            o.AppendLine();
        }
        return o.ToString();
    }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions

$report = New-Object System.Collections.Generic.List[string]
function Say([string]$text) { Write-Host $text; $report.Add($text) }
Write-Host ''
Write-Host 'SAATHI CHAT CHECK' -ForegroundColor Yellow
foreach ($app in 'WhatsApp', 'Instagram') {
    Write-Host ''
    Write-Host "Now click on your $app chat and wait for the beep." -ForegroundColor Cyan
    $name = $app.ToLower()
    $wanted = if ($app -eq 'WhatsApp') { 'front whatsapp' } else { 'front chrome' }
    $check = ''
    $best = ''
    $shown = ''
    $clock = $null
    $wait = [Diagnostics.Stopwatch]::StartNew()
    # 30 seconds to click on the app, then 20 seconds to look at it.
    while ($wait.Elapsed.TotalSeconds -lt 50) {
        try { $check = [SaathiReader]::Check($name) } catch { $check = 'error ' + $_.Exception.GetBaseException().GetType().Name }
        $first = ($check -split "`r?`n")[0]
        if ($first -ne $shown) { Write-Host "  seen: $first" -ForegroundColor DarkGray; $shown = $first }
        if ($check.StartsWith($wanted)) {
            if (-not $clock) { $clock = [Diagnostics.Stopwatch]::StartNew() }
            if ($check.Length -ge $best.Length) { $best = $check }
            if ($check -match 'test message found [1-9]' -or $clock.Elapsed.TotalSeconds -gt 20) { break }
        }
        elseif (-not $clock -and $wait.Elapsed.TotalSeconds -gt 30) { break }
        Start-Sleep -Milliseconds 700
    }
    if ($best) { $check = $best }
    $answer = 'null'
    for ($i = 0; $i -lt 3 -and $answer -eq 'null'; $i++) { $answer = [SaathiReader]::Poll($name); Start-Sleep -Milliseconds 500 }
    1..3 | ForEach-Object { [Console]::Beep(1000, 300) }
    Write-Host "DONE with $app" -ForegroundColor Green
    Say "=== $app ==="
    Say $check.Trim()
    if ($answer.StartsWith('{')) {
        $rows = @(($answer | ConvertFrom-Json).rows)
        Say "READER: works, $($rows.Count) messages"
    } else { Say "READER: nothing ($answer)" }
}
$report | Set-Clipboard
Write-Host ''
Write-Host 'Finished. The result is copied. Paste it in the chat with Ctrl+V.' -ForegroundColor Yellow
