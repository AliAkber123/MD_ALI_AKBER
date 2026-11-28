# Md. Ali Akber: academic portfolio

A Jekyll site based on the [AcademicPages](https://github.com/academicpages/academicpages.github.io) template
(top navigation, sticky profile sidebar, light/dark theme), customised for a Ph.D. researcher profile.
It is plain static output with no third-party scripts, fonts or trackers.

## Deploy to GitHub Pages (https://aliakber123.github.io)

1. Replace the contents of the `AliAkber123.github.io` repository with the contents of this folder
   (delete the old HTML5 UP files first) and push to the `main` branch.
2. In the repository go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. The workflow in `.github/workflows/jekyll.yml` builds and publishes the site on every push to `main`.
   Check the **Actions** tab for the first run.

## Preview locally

```bash
bundle install
bundle exec jekyll serve      # http://localhost:4000
```

## Where to edit things

| What | File |
| --- | --- |
| Name, bio, links, contact details in the footer, CV file path | `_config.yml` |
| Top navigation | `_data/navigation.yml` |
| Home page text | `_pages/home.html` |
| Research interests, "Recent updates", education, skills, peer review | `_data/*.yml` |
| Work experience and courses taught (CV and Teaching pages) | `_data/experience.yml` |
| Publications (one file each) | `_publications/YYYY-MM-DD-name.md` |
| Projects (one file each) | `_portfolio/NN-name.md` |
| Colours, spacing, typography | `_sass/_tokens.scss` and the other `_sass/` partials |
| Profile photo | `images/profile.jpg` (square, at least 400 px) |
| CV | replace `files/CV_Md_Ali_Akber.pdf` (keep the file name) |

**Add a publication**: copy an existing file in `_publications/`, change the front matter
(`title`, `type`: journal, conference or manuscript, `date`, `venue`, `paperurl`) and write the abstract below it.
**Add a project**: copy a file in `_portfolio/`. Images go in `images/projects/` (960 px wide, WebP or JPEG).

## Notes

- A Content-Security-Policy `<meta>` tag in `_includes/head.html` only allows resources from this site.
  If you later add analytics, embeds or external fonts, extend that policy.
- The icon font in `assets/webfonts/` is a small subset of Font Awesome Free (icons CC BY 4.0, font SIL OFL 1.1).
- The thesis PDF linked from the old site (`Group_4322.pdf`) was not part of the repository, so the thesis is
  shown as text on the CV page. To link it, add the PDF to `files/` and a `thesis_url` link in `_pages/cv.html`.
- Template licence: see `LICENSE` (MIT).
