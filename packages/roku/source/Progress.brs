' Watch progress, kept on this Roku (registry section "progress").
' Each key is a video id; the value is JSON { title, img, pos, len, ts }.

function progressSection() as Object
    return CreateObject("roRegistrySection", "progress")
end function

sub SaveProgress(id as String, title as String, img as String, seconds as Integer, length as Integer)
    if id = "" or length <= 0 then return
    sec = progressSection()
    if seconds >= length * 0.95 or seconds < 15
        ' Finished (or barely started): nothing to resume.
        if seconds >= length * 0.95 and sec.Exists(id) then sec.Delete(id)
        sec.Flush()
        return
    end if
    now = CreateObject("roDateTime").AsSeconds()
    sec.Write(id, FormatJson({ title: title, img: img, pos: seconds, len: length, ts: now }))
    sec.Flush()
end sub

sub ClearProgress(id as String)
    sec = progressSection()
    if sec.Exists(id)
        sec.Delete(id)
        sec.Flush()
    end if
end sub

' Seconds to resume from (0 = start).
function ResumePosition(id as Dynamic) as Integer
    if id = invalid then return 0
    sec = progressSection()
    if not sec.Exists(id) then return 0
    p = ParseJson(sec.Read(id))
    if p = invalid or p.pos = invalid then return 0
    return p.pos
end function

function ProgressFraction(id as Dynamic) as Float
    if id = invalid then return 0
    sec = progressSection()
    if not sec.Exists(id) then return 0
    p = ParseJson(sec.Read(id))
    if p = invalid or p.len = invalid or p.len <= 0 then return 0
    return p.pos / p.len
end function

' Newest first, at most 20.
function ProgressList() as Object
    sec = progressSection()
    out = []
    for each key in sec.GetKeyList()
        p = ParseJson(sec.Read(key))
        if p <> invalid and p.len <> invalid and p.len > 0
            p.id = key
            out.push(p)
        end if
    end for
    out.SortBy("ts", "r")
    if out.Count() > 20
        trimmed = []
        for i = 0 to 19
            trimmed.push(out[i])
        end for
        return trimmed
    end if
    return out
end function
